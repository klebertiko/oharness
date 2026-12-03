"""Doctor-style report per connection (R-PRV-07). Secret-free by construction.

Only fixed vocabulary and values this module derived travel in the report: the
credential *kind* and *origin* (never the value), the state and failure class,
the endpoint without userinfo/query/fragment, the CLI version (already clamped by
``runtime.cli_detect``) and the CLI path with the user's home directory masked.
No network call is made; CLI state comes from the same status-only probes as
``GET /providers/clis``.

``failureClass`` values ``cli-signin`` / ``cli-missing`` / ``cli-unavailable`` /
``cli-error`` are the same closed vocabulary as run-path ``provider_failure``
classes (#385 / R-PRV-03); diagnostics maps probe *state* onto that set.
"""

from __future__ import annotations

import platform
import time
from pathlib import Path
from typing import Any, Callable

from adapters.catalog import spec_for_connection
from providers.display import mask_home, mask_user_text, safe_endpoint
from runtime.cli_detect import DETECTED, detect_clis

_CLI_FAILURE = {
    "not-logged-in": "cli-signin",
    "not-installed": "cli-missing",
    "unavailable": "cli-unavailable",
    "error": "cli-error",
}

# Short in-process cache so a burst of GETs does not spawn up to six CLI probes each time.
DIAGNOSTICS_CACHE_TTL_S = 5.0


class _ReportCache:
    """Mutable holder so the slot is read and written without a module-level global rebind."""

    __slots__ = ("entry",)

    def __init__(self) -> None:
        # (stored_at, key, runner, report). The runner itself is kept and compared by
        # identity: an id() alone can be reused by a new object once the old one is freed.
        self.entry: tuple[float, int, Any, dict] | None = None


_REPORT_CACHE = _ReportCache()


def clear_diagnostics_cache() -> None:
    _REPORT_CACHE.entry = None


def _cli_path(cli: str, runner: Callable[..., Any]) -> str | None:
    for cid, _provider, cls in DETECTED:
        if cid == cli:
            prefix = cls(runner=runner).cli_argv_prefix()  # type: ignore[call-arg,attr-defined]
            return mask_home(prefix[0]) if prefix else None
    return None


async def build_report(connections: dict[str, dict[str, Any]], runner: Callable[..., Any], app_version: str, *, cwd: Path | None = None, use_cache: bool = False) -> dict:
    cache_key = hash((app_version, tuple(sorted((r.get("id"), r.get("enabled"), r.get("secretRef"), r.get("endpoint")) for r in connections.values())), str(cwd)))
    cached = _REPORT_CACHE.entry
    if use_cache and cached is not None:
        stored_at, stored_key, stored_runner, stored = cached
        if stored_key == cache_key and stored_runner is runner and (time.monotonic() - stored_at) < DIAGNOSTICS_CACHE_TTL_S:
            return stored
    detected = {d["provider"]: d for d in await detect_clis(runner, cwd=cwd)}
    cli_for_provider = {provider: cid for cid, provider, _cls in DETECTED}
    rows = []
    for row in connections.values():
        provider = row["provider"]
        kind = (spec_for_connection(row) or {}).get("credential", {}).get("kind", "none")
        entry: dict[str, Any] = {
            "id": mask_user_text(row["id"]), "provider": mask_user_text(provider), "label": mask_user_text(row["label"]),
            "enabled": bool(row.get("enabled")),
            "credentialKind": kind, "endpoint": safe_endpoint(row.get("endpoint", "")), "cli": None,
        }
        if kind == "cli" and provider in detected:
            d = detected[provider]
            entry["credentialOrigin"] = "cli"
            entry["state"] = d["state"]
            entry["failureClass"] = _CLI_FAILURE.get(d["state"])
            entry["cli"] = {"id": d["id"], "version": d["version"], "path": _cli_path(cli_for_provider[provider], runner)}
        elif kind == "api-key":
            has = bool(row.get("secretRef"))
            entry["credentialOrigin"] = "vault" if has else "none"
            entry["state"] = "configured" if has else "no-credential"
            entry["failureClass"] = None if has else "credential-missing"
        else:
            entry["credentialOrigin"] = "none"
            entry["state"] = "configured" if row.get("enabled") else "disabled"
            entry["failureClass"] = None
        rows.append(entry)
    report = {"app": {"version": app_version, "os": platform.system() or "unknown"}, "connections": rows}
    if use_cache:
        _REPORT_CACHE.entry = (time.monotonic(), cache_key, runner, report)
    return report
