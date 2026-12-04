"""SSE flow_mode: start-of-run + mid-run state changes (ADR 0066 S3)."""
from __future__ import annotations

import asyncio
import json

import pytest

from engine import RunControl, execute_harness
from flow.governor import FlowState, get_governor, reset_governor_for_tests
from flow.mode import FLOW_LAYERS_A, flow_mode_payload
from flow.preamble import PREAMBLE_VERSION, reset_preamble_for_tests, set_paraphrase_index


def _events(chunks: list[str]) -> list[tuple[str, dict]]:
    out = []
    for c in chunks:
        if not c.startswith("event: "):
            continue
        name, _, rest = c.partition("\n")
        out.append((name.removeprefix("event: ").strip(), json.loads(rest.strip().removeprefix("data: "))))
    return out


def _graph() -> dict:
    return {
        "nodes": [
            {"id": "in", "type": "input", "data": {"label": "In", "prompt": "go"}},
            {"id": "work", "type": "agent", "data": {"label": "Work", "adapter": "mock"}},
            {"id": "out", "type": "output", "data": {"label": "Out"}},
        ],
        "edges": [
            {"source": "in", "target": "work"},
            {"source": "work", "target": "out"},
        ],
    }


@pytest.fixture(autouse=True)
def _clean():
    reset_governor_for_tests()
    reset_preamble_for_tests()
    yield
    reset_governor_for_tests()
    reset_preamble_for_tests()


def test_flow_mode_payload_off_has_empty_layers() -> None:
    payload = flow_mode_payload(FlowState(enabled=False, epoch=0))
    assert payload == {"on": False, "epoch": 0, "layers": [], "paraphrase": None, "version": PREAMBLE_VERSION}


def test_flow_mode_payload_on_exposes_layer_a_and_paraphrase() -> None:
    set_paraphrase_index(1)
    payload = flow_mode_payload(FlowState(enabled=True, epoch=4))
    assert payload["on"] is True
    assert payload["epoch"] == 4
    assert payload["layers"] == list(FLOW_LAYERS_A)
    assert payload["paraphrase"] == 1
    assert payload["version"] == PREAMBLE_VERSION


def _run(*, step: bool = False, toggle_after_start=None) -> list[tuple[str, dict]]:
    async def go() -> list[str]:
        control = RunControl("flow-mode", step=step)
        chunks: list[str] = []
        toggled = False
        async for c in execute_harness(
            _graph(),
            execution_mode="mock",
            control=control,
            run_id="flow-mode",
        ):
            chunks.append(c)
            if toggle_after_start is not None and not toggled and c.startswith("event: flow_mode"):
                get_governor().replace(toggle_after_start)
                toggled = True
            if c.startswith("event: awaiting_step"):
                control.release()
        return chunks

    return _events(asyncio.run(go()))


def test_flow_off_emits_exactly_one_initial_flow_mode() -> None:
    get_governor().replace(FlowState(enabled=False, epoch=0))
    events = _run()
    modes = [(n, d) for n, d in events if n == "flow_mode"]
    assert len(modes) == 1
    assert modes[0][1]["on"] is False
    assert modes[0][1]["layers"] == []
    # Comes after run_start, before harness_done.
    names = [n for n, _ in events]
    assert names.index("run_start") < names.index("flow_mode") < names.index("harness_done")


def test_flow_on_emits_initial_flow_mode_with_layers() -> None:
    set_paraphrase_index(2)
    get_governor().replace(FlowState(enabled=True, epoch=7))
    events = _run()
    modes = [d for n, d in events if n == "flow_mode"]
    assert len(modes) == 1
    assert modes[0]["on"] is True
    assert modes[0]["epoch"] == 7
    assert modes[0]["layers"] == ["A"]
    assert modes[0]["paraphrase"] == 2


def test_mid_run_toggle_emits_a_second_flow_mode() -> None:
    get_governor().replace(FlowState(enabled=True, epoch=1))
    events = _run(step=True, toggle_after_start=FlowState(enabled=False, epoch=2))
    modes = [d for n, d in events if n == "flow_mode"]
    assert len(modes) >= 2
    assert modes[0]["on"] is True and modes[0]["epoch"] == 1
    assert any(m["on"] is False and m["epoch"] == 2 for m in modes[1:])


def test_other_event_sequence_identical_on_and_off() -> None:
    get_governor().replace(FlowState(enabled=False, epoch=0))
    off = [n for n, _ in _run() if n != "flow_mode"]
    get_governor().replace(FlowState(enabled=True, epoch=1))
    on = [n for n, _ in _run() if n != "flow_mode"]
    assert on == off
