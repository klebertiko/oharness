"""Local, opt-in human proxies for Flow A/B sessions (ADR 0066 S10 / #369).

Events stay on the device under the app data directory. Only observable
proxies are recorded — never conversation content. Recording is off until an
A/B session is started explicitly.
"""
from __future__ import annotations

import json
import re
import threading
import uuid
from pathlib import Path
from typing import Any

from data_dir import resolve_data_dir

PROXY_KINDS = frozenset(
    {
        "focus_continuous",
        "context_switch",
        "interruption",
        "time_to_first_action",
    }
)

FORBIDDEN_CONTENT_KEYS = frozenset(
    {
        "message",
        "messages",
        "content",
        "prompt",
        "system_prompt",
        "transcript",
        "text",
        "body",
        "reply",
        "input",
        "output",
        "delta",
        "chat",
        "utterance",
    }
)

_INTERRUPTION_REASONS = frozenset(
    {"deferred_notice", "operator_stop", "operator_correction"}
)

_DESTINATIONS = frozenset(
    {"chats", "forja", "studio", "plugins", "providers", "settings"}
)

_SESSION_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{8,64}$")

_lock = threading.RLock()


class AbProxyError(ValueError):
    """Invalid proxy payload or inactive A/B session."""


def _default_root() -> Path:
    return resolve_data_dir() / "flow_ab"


def sanitize_event(raw: dict[str, Any]) -> dict[str, Any]:
    """Return a content-free proxy event or raise AbProxyError."""
    if not isinstance(raw, dict):
        raise AbProxyError("event must be an object")
    kind = raw.get("kind")
    if kind not in PROXY_KINDS:
        raise AbProxyError("unknown or missing proxy kind")
    overlap = FORBIDDEN_CONTENT_KEYS & set(raw)
    if overlap:
        raise AbProxyError(f"conversation content keys are forbidden: {sorted(overlap)}")
    at = raw.get("at")
    if not isinstance(at, int) or at < 0:
        raise AbProxyError("at must be a non-negative int (ms)")

    out: dict[str, Any] = {"kind": kind, "at": at}
    run_id = raw.get("run_id")
    if run_id is not None:
        if not isinstance(run_id, str) or not run_id or len(run_id) > 128:
            raise AbProxyError("run_id must be a short string")
        out["run_id"] = run_id

    if kind == "focus_continuous":
        duration = raw.get("duration_ms")
        destination = raw.get("destination")
        if not isinstance(duration, int) or duration < 0:
            raise AbProxyError("duration_ms must be a non-negative int")
        if destination not in _DESTINATIONS:
            raise AbProxyError("destination is not a known shell destination")
        out["duration_ms"] = duration
        out["destination"] = destination
    elif kind == "context_switch":
        src, dst = raw.get("from"), raw.get("to")
        if src not in _DESTINATIONS or dst not in _DESTINATIONS:
            raise AbProxyError("from/to must be known shell destinations")
        out["from"] = src
        out["to"] = dst
    elif kind == "interruption":
        reason = raw.get("reason")
        if reason not in _INTERRUPTION_REASONS:
            raise AbProxyError("interruption reason is not allowed")
        out["reason"] = reason
    elif kind == "time_to_first_action":
        wait = raw.get("wait_ms")
        if not isinstance(wait, int) or wait < 0:
            raise AbProxyError("wait_ms must be a non-negative int")
        out["wait_ms"] = wait

    # Refuse any extra keys so a future field cannot smuggle content.
    allowed = set(out)
    extras = set(raw) - allowed
    if extras:
        raise AbProxyError(f"unexpected fields: {sorted(extras)}")
    return out


class AbProxyStore:
    """JSONL under the app data dir; one file per A/B session."""

    def __init__(self, root: Path | None = None) -> None:
        self.root = root if root is not None else _default_root()
        self._active: str | None = None
        self.root.mkdir(parents=True, exist_ok=True)

    def active_session(self) -> dict[str, Any] | None:
        marker = self.root / "active.json"
        if self._active:
            return {"session_id": self._active, "active": True}
        if not marker.is_file():
            return None
        try:
            data = json.loads(marker.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        sid = data.get("session_id")
        if not isinstance(sid, str) or not _SESSION_ID_RE.match(sid):
            return None
        self._active = sid
        return {"session_id": sid, "active": True}

    def start_session(self) -> dict[str, Any]:
        with _lock:
            sid = uuid.uuid4().hex
            self.root.mkdir(parents=True, exist_ok=True)
            marker = self.root / "active.json"
            marker.write_text(
                json.dumps({"session_id": sid, "active": True}, ensure_ascii=True),
                encoding="utf-8",
            )
            (self.root / f"{sid}.jsonl").touch(exist_ok=True)
            self._active = sid
            return {"session_id": sid, "active": True}

    def end_session(self) -> None:
        with _lock:
            marker = self.root / "active.json"
            if marker.exists():
                marker.unlink()
            self._active = None

    def append(self, raw: dict[str, Any]) -> dict[str, Any]:
        session = self.active_session()
        if session is None:
            raise AbProxyError("A/B proxy session is inactive")
        event = sanitize_event(raw)
        event["session_id"] = session["session_id"]
        path = self.root / f"{session['session_id']}.jsonl"
        line = json.dumps(event, ensure_ascii=True, separators=(",", ":"))
        with _lock:
            with path.open("a", encoding="utf-8") as fh:
                fh.write(line + "\n")
        return event

    def list_events(self, session_id: str | None = None) -> list[dict[str, Any]]:
        return self.export_events(session_id=session_id)

    def export_events(self, session_id: str | None = None) -> list[dict[str, Any]]:
        self.root.mkdir(parents=True, exist_ok=True)
        paths: list[Path]
        if session_id is not None:
            if not _SESSION_ID_RE.match(session_id):
                raise AbProxyError("invalid session_id")
            paths = [self.root / f"{session_id}.jsonl"]
        else:
            paths = sorted(self.root.glob("*.jsonl"))
        out: list[dict[str, Any]] = []
        for path in paths:
            if not path.is_file():
                continue
            for line in path.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(obj, dict) and not (FORBIDDEN_CONTENT_KEYS & set(obj)):
                    out.append(obj)
        return out

    def wipe(self) -> None:
        with _lock:
            self.end_session()
            if not self.root.exists():
                return
            for path in self.root.iterdir():
                if path.is_file() and (
                    path.suffix == ".jsonl" or path.name == "active.json"
                ):
                    path.unlink()


_store: AbProxyStore | None = None


def get_store() -> AbProxyStore:
    global _store
    if _store is None:
        _store = AbProxyStore()
    return _store


def reset_store_for_tests(root: Path | None = None) -> AbProxyStore:
    """Replace the process store (tests only)."""
    global _store
    _store = AbProxyStore(root=root) if root is not None else AbProxyStore()
    return _store
