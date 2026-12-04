"""The account order a person saves on the Providers screen is the order failover walks.

Saved through `PUT /providers/preference`, kept on the connection rows (so it
survives a restart), and read by the engine and the direct chat whenever a
request does not pin its own `preference`. The failover signal sent to the
chat carries only a connection id and a closed reason class.
"""
from __future__ import annotations

import asyncio
import json
from typing import AsyncIterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete as sa_delete

from adapters.base import AdapterConfig, AdapterResult, AgentAdapter, ProbeResult
from adapters.cli_shared import CLI_USAGE_LIMIT, CliFailure
from database import SessionLocal
from engine import RunControl, execute_harness
from main import app
from models import UsageRecord
from providers.preference import failover_reason_class
from providers.resolution import resolve_node_provider_with_failover
from providers import store as connection_store
from providers.store import load_all
from secret_store.memory import MemorySecrets
import usage_tracking


def _rows() -> dict[str, dict]:
    return {
        "anthropic": {
            "id": "anthropic", "provider": "anthropic", "label": "Pessoal",
            "residence": "cloud", "endpoint": "https://api.anthropic.com", "enabled": True,
            "secretRef": None, "defaultModel": "",
        },
        "openrouter": {
            "id": "openrouter", "provider": "openrouter", "label": "Empresa",
            "residence": "cloud", "endpoint": "https://openrouter.ai/api/v1", "enabled": True,
            "secretRef": "oharness/openrouter", "defaultModel": "anthropic/claude-opus-5",
        },
    }


def _secrets() -> MemorySecrets:
    store = MemorySecrets()
    store.put("oharness/openrouter", "sk-or-test-value")
    return store


async def _persist(rows: dict[str, dict]) -> None:
    """Every row the sidecar holds in memory was written through when it was created."""
    async with SessionLocal() as session:
        for row in rows.values():
            await connection_store.delete(session, row["id"])
            await connection_store.upsert(session, row)


@pytest.fixture()
def client():
    store = _secrets()
    connections = _rows()
    app.state.secrets_store = store
    app.state.provider_connections = connections
    with TestClient(app) as c:
        app.state.secrets_store = store
        app.state.provider_connections = connections
        asyncio.run(_persist(connections))
        yield c


async def _reload() -> dict:
    async with SessionLocal() as session:
        return await load_all(session)


async def _delete_row(connection_id: str) -> None:
    async with SessionLocal() as session:
        await connection_store.delete(session, connection_id)


# ── API + resolution ───────────────────────────────────────────────────────


def test_saved_order_through_the_api_is_followed_by_failover(client: TestClient) -> None:
    saved = client.put("/providers/preference", json={"order": ["openrouter", "anthropic"]})
    assert saved.status_code == 200
    assert saved.json() == {"order": ["openrouter", "anthropic"]}

    listed = {row["id"]: row for row in client.get("/providers/connections").json()["connections"]}
    assert listed["openrouter"]["rank"] == 0
    assert listed["anthropic"]["rank"] == 1

    connections = app.state.provider_connections
    resolved, attempts = resolve_node_provider_with_failover(
        {"providerIds": ["anthropic", "openrouter"]},
        "llm", "draft", connections=connections, secrets_store=app.state.secrets_store,
    )
    assert resolved.connection_id == "openrouter"
    assert attempts == []

    connections["openrouter"]["enabled"] = False
    resolved, attempts = resolve_node_provider_with_failover(
        {"providerIds": ["anthropic", "openrouter"]},
        "llm", "draft", connections=connections, secrets_store=app.state.secrets_store,
    )
    assert resolved.connection_id == "anthropic"
    assert [(a.connection_id, a.reason_class) for a in attempts] == [("openrouter", "unavailable")]


def test_a_pinned_preference_still_wins_over_the_saved_order(client: TestClient) -> None:
    assert client.put("/providers/preference", json={"order": ["openrouter", "anthropic"]}).status_code == 200
    resolved, _ = resolve_node_provider_with_failover(
        {"providerIds": ["anthropic", "openrouter"], "preference": ["anthropic", "openrouter"]},
        "llm", "draft", connections=app.state.provider_connections, secrets_store=app.state.secrets_store,
    )
    assert resolved.connection_id == "anthropic"


def test_saved_order_survives_a_restart(client: TestClient) -> None:
    assert client.put("/providers/preference", json={"order": ["openrouter", "anthropic"]}).status_code == 200
    reloaded = asyncio.run(_reload())
    assert reloaded["openrouter"]["rank"] == 0
    assert reloaded["anthropic"]["rank"] == 1

    # Dropping an account from the order clears its rank.
    assert client.put("/providers/preference", json={"order": ["anthropic"]}).status_code == 200
    reloaded = asyncio.run(_reload())
    assert reloaded["anthropic"]["rank"] == 0
    assert reloaded["openrouter"]["rank"] is None


def test_an_account_that_cannot_answer_now_keeps_the_rank_it_is_sent_with(client: TestClient) -> None:
    app.state.provider_connections["openrouter"]["enabled"] = False
    assert client.put("/providers/preference", json={"order": ["anthropic", "openrouter"]}).status_code == 200
    reloaded = asyncio.run(_reload())
    assert reloaded["anthropic"]["rank"] == 0
    assert reloaded["openrouter"]["rank"] == 1
    assert app.state.provider_connections["openrouter"]["rank"] == 1


def test_saving_the_order_never_brings_back_a_connection_deleted_meanwhile(client: TestClient) -> None:
    # The delete has already removed the stored row; the order request still names it.
    asyncio.run(_delete_row("openrouter"))
    assert client.put("/providers/preference", json={"order": ["openrouter", "anthropic"]}).status_code == 200
    reloaded = asyncio.run(_reload())
    assert "openrouter" not in reloaded
    assert reloaded["anthropic"]["rank"] == 1


def test_preference_refuses_unknown_and_repeated_ids(client: TestClient) -> None:
    assert client.put("/providers/preference", json={"order": ["anthropic", "ghost"]}).status_code == 404
    assert client.put("/providers/preference", json={"order": ["anthropic", "anthropic"]}).status_code == 400
    assert app.state.provider_connections["anthropic"].get("rank") is None


def test_reason_class_is_closed() -> None:
    assert failover_reason_class("usage_limit") == "usage_limit"
    assert failover_reason_class("cli-signin") == "signin"
    assert failover_reason_class("authentication") == "signin"
    assert failover_reason_class("cli-missing") == "unavailable"
    assert failover_reason_class("anything a CLI printed") == "failed"
    assert failover_reason_class(None) == "failed"


# ── Engine: the saved order decides who goes first AND who is left to try ──


class _FailsFirst(AgentAdapter):
    def __init__(self, exc: Exception) -> None:
        self.exc = exc
        self.calls = 0

    async def probe(self, config: AdapterConfig) -> ProbeResult:
        return ProbeResult(ok=True, health="live")

    async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
        raise AssertionError("not used")

    def stream(self, prompt: str, config: AdapterConfig) -> AsyncIterator[str]:
        self.calls += 1
        return _Raising(self.exc)


class _Raising:
    """An async iterator whose first step raises: a stream that fails before any text."""

    def __init__(self, exc: Exception) -> None:
        self.exc = exc

    def __aiter__(self) -> "_Raising":
        return self

    async def __anext__(self) -> str:
        raise self.exc


class _Works(AgentAdapter):
    def __init__(self) -> None:
        self.calls = 0

    async def probe(self, config: AdapterConfig) -> ProbeResult:
        return ProbeResult(ok=True, health="live")

    async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
        return AdapterResult(content="ok", tokens_used=2)

    async def stream(self, prompt: str, config: AdapterConfig) -> AsyncIterator[str]:
        self.calls += 1
        yield "answered"


def _events_from_chunks(chunks: list[str]) -> list[tuple[str, dict]]:
    out = []
    for c in chunks:
        if not c.startswith("event: "):
            continue
        name, _, rest = c.partition("\n")
        out.append((name.removeprefix("event: ").strip(), json.loads(rest.strip().removeprefix("data: "))))
    return out


def test_engine_walks_the_saved_order_and_still_tries_the_rest(monkeypatch) -> None:
    connections = _rows()
    connections["openrouter"]["rank"] = 0
    connections["anthropic"]["rank"] = 1
    first, second = _FailsFirst(RuntimeError("boom")), _Works()
    monkeypatch.setattr(
        "providers.resolution.get_adapter",
        lambda name: {"openrouter": first, "claude": second}[name],
    )
    graph = {
        "nodes": [
            {"id": "in", "type": "input", "data": {"prompt": "hi"}},
            {"id": "draft", "type": "llm", "data": {"label": "Draft", "providerIds": ["anthropic", "openrouter"]}},
        ],
        "edges": [{"source": "in", "target": "draft"}],
    }

    async def collect() -> list[str]:
        return [
            chunk async for chunk in execute_harness(
                graph, execution_mode="live", control=RunControl("t"),
                connections=connections, secrets_store=_secrets(),
            )
        ]

    events = _events_from_chunks(asyncio.run(collect()))
    assert first.calls == 1
    assert second.calls == 1
    done = next(d for n, d in events if n == "node_done" and d["node_id"] == "draft")
    assert done["connection_id"] == "anthropic"
    assert [(a["connection_id"], a["reason_class"]) for a in done["failover"]["attempts"]] == [("openrouter", "failed")]


# ── Direct chat: the chosen account first, then the saved order ────────────


def _sse(text: str) -> list[tuple[str, dict]]:
    events = []
    for block in text.split("\n\n"):
        lines = block.splitlines()
        name = next((line.removeprefix("event: ") for line in lines if line.startswith("event: ")), None)
        data = next((line.removeprefix("data: ") for line in lines if line.startswith("data: ")), None)
        if name and data:
            events.append((name, json.loads(data)))
    return events


def _direct(client: TestClient, monkeypatch, adapters: dict) -> list[tuple[str, dict]]:
    monkeypatch.setattr("providers.resolution.get_adapter", lambda name: adapters[name])
    resp = client.post("/execute/direct", json={"instruction": "hi", "mode": "live", "step": False, "connection_id": "anthropic"})
    assert resp.status_code == 200
    return _sse(resp.text)


def test_direct_chat_falls_back_along_the_saved_order(client: TestClient, monkeypatch) -> None:
    # The saved order puts Empresa first, but the chat chose Pessoal: Pessoal is tried first.
    assert client.put("/providers/preference", json={"order": ["openrouter", "anthropic"]}).status_code == 200
    limited, works = _FailsFirst(CliFailure(CLI_USAGE_LIMIT)), _Works()
    events = _direct(client, monkeypatch, {"claude": limited, "openrouter": works})

    assert limited.calls == 1
    assert works.calls == 1
    starts = [d for n, d in events if n == "node_start"]
    assert len(starts) == 1
    assert starts[0]["connection_id"] == "openrouter"
    assert starts[0]["failover"] == {"attempts": [{"connection_id": "anthropic", "reason_class": "usage_limit"}]}
    done = next(d for n, d in events if n == "node_done")
    assert done["connection_id"] == "openrouter"
    assert done["output"] == "answered"
    assert not any(n == "node_error" for n, _ in events)
    # Nothing the provider said travels in the signal.
    assert "usage limit was reached" not in json.dumps(starts[0]["failover"])


def test_direct_chat_without_a_saved_order_does_not_fall_back(client: TestClient, monkeypatch) -> None:
    limited, works = _FailsFirst(CliFailure(CLI_USAGE_LIMIT)), _Works()
    events = _direct(client, monkeypatch, {"claude": limited, "openrouter": works})

    assert works.calls == 0
    start = next(d for n, d in events if n == "node_start")
    assert start["connection_id"] == "anthropic"
    assert "failover" not in start
    error = next(d for n, d in events if n == "node_error")
    assert error["connection_id"] == "anthropic"
    assert error["provider_failure"] == CLI_USAGE_LIMIT


def test_direct_chat_resolution_failure_falls_back_too(client: TestClient, monkeypatch) -> None:
    assert client.put("/providers/preference", json={"order": ["anthropic", "openrouter"]}).status_code == 200
    app.state.provider_connections["anthropic"]["enabled"] = False
    works = _Works()
    events = _direct(client, monkeypatch, {"claude": _Works(), "openrouter": works})

    start = next(d for n, d in events if n == "node_start")
    assert start["connection_id"] == "openrouter"
    assert start["failover"] == {"attempts": [{"connection_id": "anthropic", "reason_class": "unavailable"}]}
    assert works.calls == 1


def test_engine_names_a_usage_limit_as_such_in_the_failover_signal(monkeypatch) -> None:
    connections = _rows()
    connections["anthropic"]["rank"] = 0
    connections["openrouter"]["rank"] = 1
    limited, works = _FailsFirst(CliFailure(CLI_USAGE_LIMIT)), _Works()
    monkeypatch.setattr(
        "providers.resolution.get_adapter",
        lambda name: {"openrouter": works, "claude": limited}[name],
    )
    graph = {
        "nodes": [
            {"id": "in", "type": "input", "data": {"prompt": "hi"}},
            {"id": "draft", "type": "llm", "data": {"label": "Draft", "providerIds": ["anthropic", "openrouter"]}},
        ],
        "edges": [{"source": "in", "target": "draft"}],
    }

    async def collect() -> list[str]:
        return [
            chunk async for chunk in execute_harness(
                graph, execution_mode="live", control=RunControl("t"),
                connections=connections, secrets_store=_secrets(),
            )
        ]

    events = _events_from_chunks(asyncio.run(collect()))
    done = next(d for n, d in events if n == "node_done" and d["node_id"] == "draft")
    assert done["connection_id"] == "openrouter"
    assert [(a["connection_id"], a["reason_class"]) for a in done["failover"]["attempts"]] == [("anthropic", "usage_limit")]


async def _set_budget(limit_usd: float | None) -> None:
    """Earlier tests leave usage rows (some of unknown cost) in the shared ledger;
    it is cleared so only this test's accounts decide what the cap does."""
    async with SessionLocal() as session:
        await session.execute(sa_delete(UsageRecord))
        await session.commit()
        await usage_tracking.set_budget_limit(session, limit_usd)


def test_direct_chat_fallback_whose_spend_cannot_be_counted_is_held_to_the_spend_cap(client: TestClient, monkeypatch) -> None:
    # A spend cap is set and the first fallback key account runs a model with no catalog price, so its
    # spend could not be counted: it is passed over as "budget", not run un-enforced, and
    # the next account of the saved order (a subscription, outside the cap) answers.
    seat = {
        "id": "openai", "provider": "openai", "label": "ChatGPT",
        "residence": "cloud", "endpoint": "", "enabled": True,
        "secretRef": None, "defaultModel": "",
    }
    app.state.provider_connections["openai"] = seat
    asyncio.run(_persist({"openai": seat}))
    assert client.put("/providers/preference", json={"order": ["anthropic", "openrouter", "openai"]}).status_code == 200
    app.state.provider_connections["openrouter"]["defaultModel"] = "unpriced/model-with-no-catalog-price"
    asyncio.run(_set_budget(5))
    try:
        limited, skipped, works = _FailsFirst(CliFailure(CLI_USAGE_LIMIT)), _Works(), _Works()
        events = _direct(client, monkeypatch, {"claude": limited, "openrouter": skipped, "codex": works})
    finally:
        asyncio.run(_set_budget(None))
        asyncio.run(_delete_row("openai"))

    assert limited.calls == 1
    assert skipped.calls == 0
    assert works.calls == 1
    start = next(d for n, d in events if n == "node_start")
    assert start["connection_id"] == "openai"
    assert start["failover"] == {"attempts": [
        {"connection_id": "anthropic", "reason_class": "usage_limit"},
        {"connection_id": "openrouter", "reason_class": "budget"},
    ]}


class _WorksCapturing(_Works):
    def __init__(self) -> None:
        super().__init__()
        self.system_prompts: list[str] = []

    async def stream(self, prompt: str, config: AdapterConfig) -> AsyncIterator[str]:
        self.system_prompts.append(config.system_prompt)
        async for chunk in super().stream(prompt, config):
            yield chunk


def test_direct_chat_after_failover_still_speaks_as_nilo(client: TestClient, monkeypatch) -> None:
    from nilo.voice import nilo_system_prompt

    assert client.put("/providers/preference", json={"order": ["openrouter", "anthropic"]}).status_code == 200
    limited, works = _FailsFirst(CliFailure(CLI_USAGE_LIMIT)), _WorksCapturing()
    _direct(client, monkeypatch, {"claude": limited, "openrouter": works})

    soul_head = nilo_system_prompt(None, "", "").splitlines()[0]
    assert works.system_prompts and works.system_prompts[0].startswith(soul_head)


class _WorksSeeingPrompt(_Works):
    def __init__(self) -> None:
        super().__init__()
        self.prompts: list[str] = []

    async def stream(self, prompt: str, config: AdapterConfig) -> AsyncIterator[str]:
        self.prompts.append(prompt)
        async for chunk in super().stream(prompt, config):
            yield chunk


def test_direct_chat_after_failover_keeps_the_conversation(client: TestClient, monkeypatch) -> None:
    assert client.put("/providers/preference", json={"order": ["openrouter", "anthropic"]}).status_code == 200
    limited, works = _FailsFirst(CliFailure(CLI_USAGE_LIMIT)), _WorksSeeingPrompt()
    monkeypatch.setattr("providers.resolution.get_adapter", lambda name: {"claude": limited, "openrouter": works}[name])
    resp = client.post("/execute/direct", json={
        "instruction": "e agora?", "mode": "live", "step": False, "connection_id": "anthropic",
        "context": {"thread_id": "thread-failover", "turns": [{"role": "user", "content": "meu gato se chama Bento"}]},
    })
    assert resp.status_code == 200
    assert works.prompts and "meu gato se chama Bento" in works.prompts[0]
    assert works.prompts[0].rstrip().endswith("e agora?")
