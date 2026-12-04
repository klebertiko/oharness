"""Layer B task framing + FLOW_LAYERS selection (ADR 0066 S4 / #361)."""
from __future__ import annotations

import asyncio
import json
from dataclasses import replace

import pytest

from adapters.base import AdapterConfig, AdapterResult, AgentAdapter
from engine import RunControl, execute_harness
from flow.adapter import FlowAdapter, apply_flow_to_config
from flow.framing import (
    FEEDBACK_CHANNEL,
    FRAMING_MARKER,
    META_MAX_CHARS,
    build_flow_extra,
    framing_suffix,
    summarize_gates,
)
from flow.governor import FlowState, get_governor, reset_governor_for_tests
from flow.layers import FLOW_LAYERS_A, FLOW_LAYERS_AB, FLOW_LAYERS_OFF, reset_layers_for_tests, set_flow_layers
from flow.mode import flow_mode_payload
from flow.preamble import PREAMBLE_MARKER, reset_preamble_for_tests


@pytest.fixture(autouse=True)
def _clean():
    reset_governor_for_tests()
    reset_preamble_for_tests()
    reset_layers_for_tests()
    yield
    reset_governor_for_tests()
    reset_preamble_for_tests()
    reset_layers_for_tests()


def test_build_flow_extra_requires_meta_and_caps_length() -> None:
    assert build_flow_extra(meta=None) is None
    assert build_flow_extra(meta="   ") is None
    long = "x" * (META_MAX_CHARS + 40)
    extra = build_flow_extra(meta=long, ready="Pass Gate QA", feedback=None)
    assert extra is not None
    assert len(extra["meta"]) == META_MAX_CHARS
    assert extra["ready"] == "Pass Gate QA"
    assert extra["feedback"] == FEEDBACK_CHANNEL


def test_summarize_gates_lists_labels_or_none() -> None:
    assert summarize_gates([]) is None
    assert summarize_gates([{"id": "a", "type": "agent", "data": {"label": "Work"}}]) is None
    text = summarize_gates(
        [
            {"id": "g1", "type": "gate", "data": {"label": "QA"}},
            {"id": "g2", "type": "gate", "data": {}},
        ]
    )
    assert text is not None
    assert "QA" in text
    assert "g2" in text


def test_framing_absent_without_meta_even_when_ab_selected() -> None:
    set_flow_layers(FLOW_LAYERS_AB)
    get_governor().replace(FlowState(enabled=True, epoch=1))
    cfg = AdapterConfig(adapter="mock", model="m", system_prompt="base")
    applied = apply_flow_to_config(cfg, FlowState(enabled=True, epoch=1))
    assert PREAMBLE_MARKER in applied.system_prompt
    assert FRAMING_MARKER not in applied.system_prompt


def test_framing_appended_once_after_preamble_when_ab_and_meta() -> None:
    set_flow_layers(FLOW_LAYERS_AB)
    state = FlowState(enabled=True, epoch=1)
    get_governor().replace(state)
    flow = build_flow_extra(meta="Ship the release", ready="Pass Gate QA")
    assert flow is not None
    cfg = AdapterConfig(adapter="mock", model="m", system_prompt="base", extra={"flow": flow})
    applied = apply_flow_to_config(cfg, state)
    prompt = applied.system_prompt
    assert PREAMBLE_MARKER in prompt
    assert FRAMING_MARKER in prompt
    assert prompt.index(PREAMBLE_MARKER) < prompt.index(FRAMING_MARKER)
    assert "Ship the release" in prompt
    assert "Pass Gate QA" in prompt
    assert FEEDBACK_CHANNEL in prompt
    # Idempotent after broker-style append.
    brokered = replace(applied, system_prompt=applied.system_prompt + "\nTOOL_DATA_RULE")
    again = apply_flow_to_config(brokered, state)
    assert again.system_prompt.count(FRAMING_MARKER) == 1
    assert again.system_prompt.count(PREAMBLE_MARKER) == 1
    assert again.extra == cfg.extra
    assert again.temperature == cfg.temperature


def test_layer_a_only_never_adds_framing() -> None:
    set_flow_layers(FLOW_LAYERS_A)
    state = FlowState(enabled=True, epoch=1)
    flow = build_flow_extra(meta="Ship the release", ready="Pass Gate QA")
    cfg = AdapterConfig(adapter="mock", model="m", system_prompt="base", extra={"flow": flow})
    applied = apply_flow_to_config(cfg, state)
    assert PREAMBLE_MARKER in applied.system_prompt
    assert FRAMING_MARKER not in applied.system_prompt


def test_layers_off_adds_neither_preamble_nor_framing() -> None:
    set_flow_layers(FLOW_LAYERS_OFF)
    state = FlowState(enabled=True, epoch=1)
    flow = build_flow_extra(meta="Ship the release")
    cfg = AdapterConfig(adapter="mock", model="m", system_prompt="base", extra={"flow": flow})
    applied = apply_flow_to_config(cfg, state)
    assert applied.system_prompt == "base"
    assert applied.extra == cfg.extra


def test_flow_mode_layers_follow_flow_layers_selection() -> None:
    get_governor().replace(FlowState(enabled=True, epoch=3))
    set_flow_layers(FLOW_LAYERS_OFF)
    assert flow_mode_payload()["layers"] == []
    set_flow_layers(FLOW_LAYERS_A)
    assert flow_mode_payload()["layers"] == ["A"]
    set_flow_layers(FLOW_LAYERS_AB)
    assert flow_mode_payload()["layers"] == ["A", "B"]


def test_framing_suffix_is_empty_without_meta() -> None:
    assert framing_suffix(None) == ""
    assert framing_suffix({}) == ""
    assert framing_suffix({"meta": "  "}) == ""


def _events(chunks: list[str]) -> list[tuple[str, dict]]:
    out = []
    for c in chunks:
        if not c.startswith("event: "):
            continue
        name, _, rest = c.partition("\n")
        out.append((name.removeprefix("event: ").strip(), json.loads(rest.strip().removeprefix("data: "))))
    return out


def test_harness_with_goal_and_gate_passes_flow_extra_under_ab(monkeypatch: pytest.MonkeyPatch) -> None:
    set_flow_layers(FLOW_LAYERS_AB)
    get_governor().replace(FlowState(enabled=True, epoch=1))
    seen: list[AdapterConfig] = []

    class Capturing(AgentAdapter):
        async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
            seen.append(config)
            return AdapterResult(content="ok")

        async def stream(self, prompt: str, config: AdapterConfig):
            seen.append(config)
            yield "ok"

        async def stream_events(self, prompt: str, config: AdapterConfig):
            seen.append(config)
            yield {"kind": "text", "text": "done"}

        async def probe(self, config: AdapterConfig):
            from adapters.base import ProbeResult

            return ProbeResult(ok=True, health="live", detail="ok")

    monkeypatch.setattr("engine.get_adapter", lambda name: FlowAdapter(Capturing()))
    graph = {
        "nodes": [
            {"id": "in", "type": "input", "data": {"label": "In", "prompt": "go"}},
            {
                "id": "work",
                "type": "agent",
                "data": {"label": "Work", "adapter": "mock", "goal": "Finish the report"},
            },
            {"id": "gate", "type": "gate", "data": {"label": "QA", "mockOutcome": "pass"}},
            {"id": "out", "type": "output", "data": {"label": "Out"}},
        ],
        "edges": [
            {"source": "in", "target": "work"},
            {"source": "work", "target": "gate", "sourceHandle": "out"},
            {"source": "gate", "target": "out", "sourceHandle": "pass"},
        ],
    }

    async def go() -> list[str]:
        chunks: list[str] = []
        async for c in execute_harness(graph, execution_mode="mock", control=RunControl("s4"), run_id="s4"):
            chunks.append(c)
        return chunks

    events = _events(asyncio.run(go()))
    assert any(n == "flow_mode" and d.get("layers") == ["A", "B"] for n, d in events)
    assert seen, "adapter must have been invoked"
    cfg = seen[0]
    assert "flow" in cfg.extra
    assert cfg.extra["flow"]["meta"] == "Finish the report"
    assert "QA" in (cfg.extra["flow"].get("ready") or "")
    assert FRAMING_MARKER in cfg.system_prompt
    assert PREAMBLE_MARKER in cfg.system_prompt


def test_harness_without_goal_gets_only_layer_a(monkeypatch: pytest.MonkeyPatch) -> None:
    set_flow_layers(FLOW_LAYERS_AB)
    get_governor().replace(FlowState(enabled=True, epoch=1))
    seen: list[AdapterConfig] = []

    class Capturing(AgentAdapter):
        async def stream_events(self, prompt: str, config: AdapterConfig):
            seen.append(config)
            yield {"kind": "text", "text": "done"}

        async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
            return AdapterResult(content="ok")

        async def stream(self, prompt: str, config: AdapterConfig):
            yield "ok"

        async def probe(self, config: AdapterConfig):
            from adapters.base import ProbeResult

            return ProbeResult(ok=True, health="live", detail="ok")

    monkeypatch.setattr("engine.get_adapter", lambda name: FlowAdapter(Capturing()))
    graph = {
        "nodes": [
            {"id": "in", "type": "input", "data": {"label": "In", "prompt": "go"}},
            {"id": "work", "type": "agent", "data": {"label": "Work", "adapter": "mock"}},
            {"id": "out", "type": "output", "data": {"label": "Out"}},
        ],
        "edges": [{"source": "in", "target": "work"}, {"source": "work", "target": "out"}],
    }

    async def go() -> None:
        async for _ in execute_harness(graph, execution_mode="mock", control=RunControl("s4b"), run_id="s4b"):
            pass

    asyncio.run(go())
    assert seen
    assert "flow" not in seen[0].extra or not (seen[0].extra.get("flow") or {}).get("meta")
    assert PREAMBLE_MARKER in seen[0].system_prompt
    assert FRAMING_MARKER not in seen[0].system_prompt
