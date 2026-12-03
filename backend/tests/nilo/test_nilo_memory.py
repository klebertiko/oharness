"""What Nilo remembers is written, edited and forgotten by the person only."""
from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient

from adapters.base import AdapterConfig, AdapterResult, AgentAdapter
from main import app
from nilo.memory import FORGET_PHRASE
from nilo.voice import memory_block_for, nilo_system_prompt
from providers.resolution import ResolvedProvider

SECRET_KEY = "sk-or-" + "a" * 24
BEARER = "Bearer " + "b" * 20
URL = "https://user:s3cret@example.com/report"


class Capturing(AgentAdapter):
    def __init__(self) -> None:
        self.system = ""

    async def invoke(self, prompt, config):
        return AdapterResult(content="ok", tokens_used=1)

    async def stream(self, prompt, config):
        yield "ok"

    async def stream_events(self, prompt, config):
        self.system = config.system_prompt
        yield {"kind": "text", "text": "ok"}
        yield {"kind": "usage", "tokens": 1}


@pytest.fixture()
def client():
    with TestClient(app) as client:
        yield client


@pytest.fixture(autouse=True)
def _empty(client: TestClient):
    client.delete("/nilo/memory", params={"all": "true", "confirm": FORGET_PHRASE})
    yield


def test_only_the_person_writes_memory(client: TestClient) -> None:
    """No route lets anything but the person's own screen store a memory."""
    assert client.post("/nilo/memory/proposals", json={"kind": "rule", "text": "x"}).status_code in (404, 405)
    assert client.get("/nilo/memory/export").status_code in (404, 405)
    created = client.post("/nilo/memory", json={"kind": "rule", "text": "responda em pt-BR"})
    assert created.status_code == 201
    assert set(created.json()) == {"id", "kind", "text", "pinned", "created_at", "updated_at"}
    prompt = nilo_system_prompt(None, asyncio.run(memory_block_for(None)), "")
    assert prompt.index("responda em pt-BR") < prompt.index("Your name is Nilo")


def test_a_secret_is_redacted_before_it_is_stored(client: TestClient) -> None:
    created = client.post("/nilo/memory", json={
        "kind": "fact", "text": f"chave {SECRET_KEY} {BEARER} em {URL}",
    })
    assert created.status_code == 201, created.text
    stored = created.json()["text"]
    assert SECRET_KEY not in stored
    assert BEARER not in stored
    assert "s3cret" not in stored
    assert "redacted" in stored


def test_forgetting_everything_removes_the_block_from_the_next_prompt(client: TestClient) -> None:
    assert client.post("/nilo/memory", json={"kind": "rule", "text": "nunca faça push"}).status_code == 201
    refused = client.delete("/nilo/memory", params={"all": "true", "confirm": "não"})
    assert refused.status_code == 422
    assert refused.json()["detail"]["code"] == "nilo.memory.error.confirm"
    wiped = client.delete("/nilo/memory", params={"all": "true", "confirm": FORGET_PHRASE})
    assert wiped.status_code == 200
    assert wiped.json()["deleted"] >= 1
    prompt = nilo_system_prompt(None, asyncio.run(memory_block_for(None)), "")
    assert "nunca faça push" not in prompt
    assert "<nilo_memory>" not in prompt


def test_a_person_can_edit_and_forget_one_memory(client: TestClient) -> None:
    created = client.post("/nilo/memory", json={"kind": "profile", "text": "gosta de chá"}).json()
    edited = client.patch(f"/nilo/memory/{created['id']}", json={"text": "gosta de café", "pinned": True})
    assert edited.status_code == 200
    assert edited.json()["text"] == "gosta de café"
    assert edited.json()["pinned"] is True
    deleted = client.delete(f"/nilo/memory/{created['id']}")
    assert deleted.status_code == 204
    assert all(item["id"] != created["id"] for item in client.get("/nilo/memory").json())


def test_a_rule_is_respected_on_the_next_turn(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    assert client.post("/nilo/memory", json={"kind": "rule", "text": "use frases curtas"}).status_code == 201
    cap = Capturing()

    def _resolved(*_a, **_k):
        return ResolvedProvider("ollama", cap, AdapterConfig(adapter="ollama", model="m", endpoint="http://127.0.0.1:9"), "c1", "C1")

    monkeypatch.setattr("routers.execution.resolve_node_provider", _resolved)
    response = client.post("/execute/direct", json={"instruction": "olá", "mode": "live", "connection_id": "c1"})
    assert response.status_code == 200
    assert "use frases curtas" in cap.system
    assert cap.system.index("use frases curtas") < cap.system.index("Your name is Nilo")


def test_too_many_characters_are_refused_with_a_reason(client: TestClient) -> None:
    response = client.post("/nilo/memory", json={"kind": "fact", "text": "a" * 601})
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "nilo.memory.error.tooLong"
    assert client.get("/nilo/memory").json() == []
