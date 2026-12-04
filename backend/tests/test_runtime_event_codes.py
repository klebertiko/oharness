"""Contract: runtime_selected / node_skipped carry closed `code`s; reason never carries stderr."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from adapters.base import AdapterConfig, AdapterResult, AgentAdapter
from engine import STATUS_COMPLETE, RunControl, execute_harness
from runtime.event_codes import NODE_SKIPPED_CODES, RUNTIME_SELECTED_CODES
from runtime.router import select_runtime
from secret_store.memory import MemorySecrets

SCHEMA = json.loads(
    (Path(__file__).resolve().parent.parent / "oharness" / "schema" / "run-event.schema.json").read_text(
        encoding="utf-8"
    )
)
_VALIDATE = Draft202012Validator(SCHEMA)

SECRET_STDERR = "SECRET=/Users/leak/.config/keys.json\nTraceback (most recent call last):\n  File"


class _ScriptedAdapter(AgentAdapter):
    def __init__(self, outputs_by_label: dict[str, str], *, fail_labels: frozenset[str] = frozenset()) -> None:
        self._outputs = outputs_by_label
        self._fail_labels = fail_labels

    async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
        label = config.extra.get("label", "")
        if label in self._fail_labels:
            raise RuntimeError(SECRET_STDERR)
        return AdapterResult(content=self._outputs.get(label, "no script"))

    async def stream(self, prompt: str, config: AdapterConfig):
        label = config.extra.get("label", "")
        if label in self._fail_labels:
            raise RuntimeError(SECRET_STDERR)
        yield self._outputs.get(label, "no script")


def _connections() -> dict[str, dict]:
    return {
        "anthropic": {
            "id": "anthropic",
            "provider": "anthropic",
            "label": "Anthropic",
            "residence": "cloud",
            "endpoint": "https://api.anthropic.com",
            "enabled": True,
            "secretRef": None,
        }
    }


def _events(chunks: list[str]) -> list[tuple[str, dict]]:
    out: list[tuple[str, dict]] = []
    for chunk in chunks:
        if not chunk.startswith("event: "):
            continue
        name, _, rest = chunk.partition("\n")
        name = name.removeprefix("event: ").strip()
        data_line = rest.strip().removeprefix("data: ")
        out.append((name, json.loads(data_line)))
    return out


def test_runtime_selected_codes_are_closed() -> None:
    assert RUNTIME_SELECTED_CODES == frozenset({"cli_not_found"})
    assert NODE_SKIPPED_CODES == frozenset({"no_matching_condition"})


def test_select_runtime_emits_cli_not_found_code_without_probe_path() -> None:
    choice = select_runtime(
        {"preferred": "cli", "cli": "claude"},
        probe=lambda _name: None,
    )
    assert choice.code == "cli_not_found"
    assert choice.code in RUNTIME_SELECTED_CODES
    assert "/opt/" not in choice.reason
    assert SECRET_STDERR not in choice.reason


def test_select_runtime_preferred_path_has_empty_code() -> None:
    choice = select_runtime(
        {"preferred": "cli", "cli": "claude"},
        probe=lambda name: f"/opt/{name}",
    )
    assert choice.code == ""
    assert choice.reason == ""


@pytest.mark.timeout(30)
def test_execute_runtime_and_skip_codes_never_carry_adapter_stderr(monkeypatch: pytest.MonkeyPatch) -> None:
    harness = {
        "nodes": [
            {
                "id": "gate",
                "type": "agent",
                "data": {"label": "Gate", "providerIds": ["anthropic"], "prompt": "check"},
            },
            {"id": "accepted", "type": "agent", "data": {"label": "Accepted", "providerIds": ["anthropic"]}},
            {"id": "rejected", "type": "agent", "data": {"label": "Rejected", "providerIds": ["anthropic"]}},
            {"id": "boom", "type": "agent", "data": {"label": "Boom", "providerIds": ["anthropic"]}},
        ],
        "edges": [
            {"source": "gate", "target": "accepted", "data": {"condition": "accept"}},
            {"source": "gate", "target": "rejected", "data": {"condition": "reject"}},
            {"source": "accepted", "target": "boom"},
        ],
        "runtime": {"preferred": "cli", "cli": "claude"},
    }
    monkeypatch.setattr(
        "providers.resolution.get_adapter",
        lambda _name: _ScriptedAdapter(
            {"Gate": "Verdict: ACCEPT — looks good.", "Accepted": "ok", "Boom": "no"},
            fail_labels=frozenset({"Boom"}),
        ),
    )

    async def go() -> list[str]:
        control = RunControl("codes-contract")
        return [
            c
            async for c in execute_harness(
                harness,
                execution_mode="live",
                control=control,
                run_id="codes-contract",
                connections=_connections(),
                secrets_store=MemorySecrets(),
                probe=lambda _name: None,
            )
        ]

    events = _events(asyncio.run(go()))
    runtime = [d for n, d in events if n == "runtime_selected"]
    skipped = [d for n, d in events if n == "node_skipped"]
    assert runtime, "expected runtime_selected"
    assert skipped, "expected node_skipped for the branch not taken"
    assert any(n == "node_error" for n, _ in events), "adapter failure must still surface as node_error"

    for data in runtime + skipped:
        reason = str(data.get("reason", ""))
        assert SECRET_STDERR not in reason
        assert "keys.json" not in reason
        assert "/Users/leak" not in reason
        code = data.get("code", "")
        assert isinstance(code, str)
        if code:
            assert code in RUNTIME_SELECTED_CODES | NODE_SKIPPED_CODES, code

    assert runtime[0]["code"] == "cli_not_found"
    assert runtime[0]["code"] in RUNTIME_SELECTED_CODES
    for data in skipped:
        assert data["code"] == "no_matching_condition"
        assert data["code"] in NODE_SKIPPED_CODES
        _VALIDATE.validate({"sequence": 1, "event": "node_skipped", "data": data})

    _VALIDATE.validate({"sequence": 1, "event": "runtime_selected", "data": runtime[0]})
    # Skipped branch must not have been treated as success of the boom path alone.
    assert any(d.get("status") in (STATUS_COMPLETE, "error") for n, d in events if n == "harness_done")
