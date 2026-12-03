"""S10 (#369): local human proxies for A/B — opt-in, no message content."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from flow.ab_proxies import (
    FORBIDDEN_CONTENT_KEYS,
    PROXY_KINDS,
    AbProxyError,
    AbProxyStore,
    sanitize_event,
)


@pytest.fixture()
def store(tmp_path: Path) -> AbProxyStore:
    return AbProxyStore(root=tmp_path / "flow_ab")


def test_store_is_inactive_by_default(store: AbProxyStore) -> None:
    assert store.active_session() is None
    assert store.list_events() == []


def test_events_are_refused_until_an_ab_session_is_started(store: AbProxyStore) -> None:
    with pytest.raises(AbProxyError, match="inactive"):
        store.append(
            {
                "kind": "context_switch",
                "at": 1,
                "from": "chats",
                "to": "studio",
                "run_id": "r1",
            }
        )


def test_start_session_is_explicit_opt_in(store: AbProxyStore) -> None:
    session = store.start_session()
    assert session["active"] is True
    assert session["session_id"]
    assert store.active_session()["session_id"] == session["session_id"]


def test_append_records_only_whitelisted_proxy_fields(store: AbProxyStore) -> None:
    store.start_session()
    store.append(
        {
            "kind": "focus_continuous",
            "at": 100,
            "duration_ms": 1500,
            "destination": "chats",
            "run_id": "r1",
        }
    )
    store.append(
        {
            "kind": "interruption",
            "at": 200,
            "reason": "deferred_notice",
            "run_id": "r1",
        }
    )
    store.append(
        {
            "kind": "time_to_first_action",
            "at": 300,
            "wait_ms": 420,
            "run_id": "r1",
        }
    )
    events = store.list_events()
    assert [e["kind"] for e in events] == [
        "focus_continuous",
        "interruption",
        "time_to_first_action",
    ]
    assert all("message" not in e and "content" not in e and "prompt" not in e for e in events)


@pytest.mark.parametrize("key", sorted(FORBIDDEN_CONTENT_KEYS))
def test_sanitize_rejects_conversation_content_keys(key: str) -> None:
    with pytest.raises(AbProxyError, match="content"):
        sanitize_event(
            {
                "kind": "context_switch",
                "at": 1,
                "from": "chats",
                "to": "studio",
                key: "hello operator",
            }
        )


def test_unknown_kind_is_rejected() -> None:
    with pytest.raises(AbProxyError, match="kind"):
        sanitize_event({"kind": "chat_message", "at": 1, "text": "nope"})


def test_proxy_kinds_cover_the_measurement_plan() -> None:
    assert PROXY_KINDS == {
        "focus_continuous",
        "context_switch",
        "interruption",
        "time_to_first_action",
    }


def test_end_session_stops_recording_and_keeps_export(store: AbProxyStore) -> None:
    sid = store.start_session()["session_id"]
    store.append(
        {
            "kind": "context_switch",
            "at": 1,
            "from": "chats",
            "to": "providers",
            "run_id": "r1",
        }
    )
    store.end_session()
    assert store.active_session() is None
    with pytest.raises(AbProxyError, match="inactive"):
        store.append(
            {
                "kind": "context_switch",
                "at": 2,
                "from": "providers",
                "to": "chats",
                "run_id": "r1",
            }
        )
    exported = store.export_events(session_id=sid)
    assert len(exported) == 1
    assert exported[0]["kind"] == "context_switch"


def test_wipe_deletes_local_files(store: AbProxyStore) -> None:
    store.start_session()
    store.append(
        {
            "kind": "focus_continuous",
            "at": 1,
            "duration_ms": 10,
            "destination": "chats",
            "run_id": "r1",
        }
    )
    store.end_session()
    assert any(store.root.glob("*.jsonl"))
    store.wipe()
    assert store.list_events() == []
    assert not any(store.root.glob("*.jsonl"))
    assert store.active_session() is None


def test_persisted_jsonl_never_holds_message_bodies(store: AbProxyStore) -> None:
    store.start_session()
    store.append(
        {
            "kind": "interruption",
            "at": 9,
            "reason": "operator_stop",
            "run_id": "r9",
        }
    )
    raw = "\n".join(p.read_text(encoding="utf-8") for p in store.root.glob("*.jsonl"))
    for banned in ("prompt", '"message"', "transcript", "system_prompt"):
        assert banned not in raw.lower()
    for line in raw.splitlines():
        if not line.strip():
            continue
        obj = json.loads(line)
        assert not (FORBIDDEN_CONTENT_KEYS & set(obj))


def test_proxy_module_has_no_network_path() -> None:
    """Nothing leaves the device: the store only touches files under its root."""
    import ast
    import inspect

    import flow.ab_proxies as mod

    tree = ast.parse(inspect.getsource(mod))
    imported = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported.add(node.module.split(".")[0])
    network = {"socket", "http", "urllib", "httpx", "requests", "aiohttp", "smtplib", "ftplib", "websockets", "ssl"}
    assert not (imported & network), imported & network
