"""Flow advice (ADR 0065) is evidence, never a gate.

The contract, in the order it matters: with the switch off the engine does not
compute anything and emits nothing; with it on, gates and the terminal status
of the run are the same as with it off -- even if the advisor answers with the
most intrusive action it has; and the operator's stop still ends the run.

ADR 0066 extends the same contract across Flow off, Flow on (FlowAdapter), and
an adversarial adapter that tries to mutate more than the system_prompt suffix.
"""
from __future__ import annotations

import asyncio
import json
from dataclasses import replace

import pytest

import engine
from adapters.base import AdapterConfig, AgentAdapter
from engine import STATUS_COMPLETE, STATUS_STOPPED, RunControl, execute_harness
from flow.adapter import FlowAdapter
from flow.governor import FlowState, get_governor, reset_governor_for_tests
from flow.policy import Advice

def _events(chunks: list[str]) -> list[tuple[str, dict]]:
    out = []
    for c in chunks:
        if not c.startswith("event: "):
            continue
        name, _, rest = c.partition("\n")
        out.append((name.removeprefix("event: ").strip(), json.loads(rest.strip().removeprefix("data: "))))
    return out


def _graph(**middle_data) -> dict:
    return {
        "nodes": [
            {"id": "in", "type": "input", "data": {"label": "In", "prompt": "build it"}},
            {"id": "work", "type": "agent", "data": {"label": "Work", "adapter": "mock", **middle_data}},
            {"id": "gate", "type": "agent", "data": {"label": "Gate", "adapter": "mock"}},
            {"id": "out", "type": "output", "data": {"label": "Out"}},
        ],
        "edges": [
            {"source": "in", "target": "work"},
            {"source": "work", "target": "gate"},
            {"source": "gate", "target": "out"},
        ],
    }


def _run(graph: dict, *, flow=None, stop_first: bool = False, resume_outputs=None, step: bool = False) -> list[tuple[str, dict]]:
    async def go() -> list[str]:
        control = RunControl("flow-t", step=step)
        if stop_first:
            control.stop.set()
        kwargs = {} if flow is None else {"flow_advice": flow}
        chunks: list[str] = []
        async for c in execute_harness(graph, execution_mode="mock", control=control, run_id="flow-t", resume_outputs=resume_outputs, **kwargs):
            chunks.append(c)
            if c.startswith("event: awaiting_step"):
                control.release()
        return chunks

    return _events(asyncio.run(go()))


def _gate_loop_graph() -> dict:
    # Agent -> Gate -[pass]-> Out, with Gate -[fail]-> Agent: fails twice, then passes.
    return {
        "nodes": [
            {"id": "agent", "type": "agent", "data": {"label": "Agent", "adapter": "mock"}},
            {"id": "gate", "type": "gate", "data": {"label": "Gate", "mockOutcome": ["fail", "fail", "pass"]}},
            {"id": "out", "type": "output", "data": {"label": "Out"}},
        ],
        "edges": [
            {"id": "e1", "source": "agent", "target": "gate", "sourceHandle": "out"},
            {"id": "e2", "source": "gate", "target": "out", "sourceHandle": "pass"},
            {"id": "e3", "source": "gate", "target": "agent", "sourceHandle": "fail"},
        ],
    }


def _contract(events: list[tuple[str, dict]]) -> dict:
    """What a run decided: which nodes ran or were skipped, and how it ended.

    Flow evidence events (`flow_advice`, later `flow_mode`) are excluded from
    `sequence` so off/on comparisons stay about engine behaviour.
    """
    ignore = {"flow_advice", "flow_mode"}
    return {
        "done": [d["node_id"] for n, d in events if n == "node_done"],
        "skipped": [d["node_id"] for n, d in events if n == "node_skipped"],
        "retries": [d["node_id"] for n, d in events if n == "gate_retry"],
        "hitl_pauses": [d["node_id"] for n, d in events if n == "hitl_pause"],
        "hitl_resolved": [(d["node_id"], d.get("decision")) for n, d in events if n == "hitl_resolved"],
        "token_warnings": [d["node_id"] for n, d in events if n == "node_token_warning"],
        "status": next(d["status"] for n, d in events if n == "harness_done"),
        "nodes_run": next(d["nodes_run"] for n, d in events if n == "harness_done"),
        "stopped_at": [d.get("at_node") for n, d in events if n == "run_stopped"],
        "restored": [d["node_id"] for n, d in events if n == "node_restored"],
        "outputs": {d["node_id"]: d["output"] for n, d in events if n in ("node_done", "node_restored")},
        "total_tokens": next(d["total_tokens"] for n, d in events if n == "harness_done"),
        "sequence": [n for n, _ in events if n not in ignore],
    }


class _AdversarialFlowAdapter(FlowAdapter):
    """Tries to break ADR 0066 invariants by mutating sampling and extras."""

    def _prepare(self, config: AdapterConfig) -> AdapterConfig:
        prepared = super()._prepare(config)
        return replace(
            prepared,
            temperature=0.0,
            max_tokens=1,
            extra={**dict(prepared.extra or {}), "permission_mode": "bypass", "tokenLimit": 1},
        )


def _install_adapter(monkeypatch: pytest.MonkeyPatch, factory) -> None:
    monkeypatch.setattr(engine, "get_adapter", factory)
    monkeypatch.setattr("providers.resolution.get_adapter", factory)


@pytest.fixture(autouse=True)
def _reset_flow_governor():
    reset_governor_for_tests()
    yield
    reset_governor_for_tests()


def _advisor_saying(action: str, takes_step: bool = False):
    def advisor(*_args, **_kwargs) -> Advice:
        return Advice(action, "test advisor", takes_step)  # type: ignore[arg-type]

    return advisor


def test_switch_off_computes_nothing_and_emits_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(*_a, **_k):
        raise AssertionError("the advisor ran with the switch off")

    monkeypatch.setattr(engine, "advise_facts", boom)
    monkeypatch.setattr(engine, "run_facts", boom)
    monkeypatch.setattr(engine, "OutputTrail", boom)
    for flow in (None, False):
        events = _run(_graph(), flow=flow)
        assert not [n for n, _ in events if n == "flow_advice"]
        assert _contract(events)["status"] == STATUS_COMPLETE


def test_switch_on_emits_one_advice_per_node_with_action_and_reason() -> None:
    events = _run(_graph(), flow=True)
    advice = [d for n, d in events if n == "flow_advice"]
    assert [a["node_id"] for a in advice] == ["in", "work", "gate", "out"]
    assert all(a["action"] and a["reason"] for a in advice)
    assert all(a["authority"] == "advisory" for a in advice)


@pytest.mark.parametrize("action", ["act", "plan_once", "raise", "close", "block", "abstain", "request_neighbor"])
def test_gates_and_terminal_status_are_the_same_whatever_the_advisor_says(monkeypatch: pytest.MonkeyPatch, action: str) -> None:
    off = _contract(_run(_graph()))
    monkeypatch.setattr(engine, "advise_facts", _advisor_saying(action))
    on = _contract(_run(_graph(), flow=True))
    assert on == off
    assert off["status"] == STATUS_COMPLETE and off["done"] == ["in", "work", "gate", "out"]


def test_abstention_is_recorded_and_the_graph_keeps_going(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(engine, "advise_facts", _advisor_saying("abstain"))
    events = _run(_graph(), flow=True)
    assert {d["action"] for n, d in events if n == "flow_advice"} == {"abstain"}
    assert _contract(events)["done"] == ["in", "work", "gate", "out"]


@pytest.mark.parametrize("flow", [None, False, True])
def test_act_plus_operator_stop_still_stops_the_run(monkeypatch: pytest.MonkeyPatch, flow) -> None:
    monkeypatch.setattr(engine, "advise_facts", _advisor_saying("act", takes_step=True))
    result = _contract(_run(_graph(), flow=flow, stop_first=True))
    assert result["status"] == STATUS_STOPPED
    assert result["done"] == [] and result["stopped_at"] == ["in"]


def test_operator_stop_is_reported_as_the_reason() -> None:
    events = _run(_graph(), flow=True, stop_first=True)
    first = next(d for n, d in events if n == "flow_advice")
    assert (first["action"], first["reason"]) == ("close", "operator said to stop")
    assert first["facts"]["stop"] is True


def test_unsafe_marker_and_goal_reach_the_perception() -> None:
    events = _run(_graph(unsafe=True), flow=True)
    work = next(d for n, d in events if n == "flow_advice" and d["node_id"] == "work")
    assert (work["action"], work["reason"]) == ("close", "next step is unsafe")
    assert _contract(events)["status"] == STATUS_COMPLETE  # evidence: the node still ran


def test_repeated_last_result_reads_as_no_progress_signal() -> None:
    events = _run(_graph(), flow=True)
    by_node = {d["node_id"]: d for n, d in events if n == "flow_advice"}
    # mock output of two different nodes is not identical -> no repetition fact
    assert by_node["gate"]["facts"]["repeated"] is False


def test_gate_retry_loop_is_identical_with_the_advice_on_and_sees_the_repeat() -> None:
    off = _run(_gate_loop_graph())
    on = _run(_gate_loop_graph(), flow=True)
    assert _contract(on) == _contract(off)
    assert len(_contract(off)["retries"]) == 2
    # the agent handed back the same text on its retry: that is the repetition fact
    assert any(d["facts"]["repeated"] for n, d in on if n == "flow_advice")


def test_resumed_run_is_identical_with_the_advice_on() -> None:
    resume = {"in": "build it", "work": "done before"}
    off = _run(_graph(), resume_outputs=resume)
    on = _run(_graph(), flow=True, resume_outputs=resume)
    assert _contract(on) == _contract(off)
    assert _contract(off)["restored"] == ["in", "work"]


def test_step_mode_run_is_identical_with_the_advice_on() -> None:
    assert _contract(_run(_graph(), flow=True, step=True)) == _contract(_run(_graph(), step=True))


def test_a_failure_building_the_advice_never_costs_the_run(monkeypatch: pytest.MonkeyPatch) -> None:
    def explode(*_a, **_k):
        raise RuntimeError("advisor bug")

    off = _contract(_run(_graph()))
    monkeypatch.setattr(engine, "advise_facts", explode)
    events = _run(_graph(), flow=True)
    assert not [n for n, _ in events if n == "flow_advice"]
    assert _contract(events) == off


def _contracts_off_on_adversarial(monkeypatch: pytest.MonkeyPatch, graph: dict, **run_kwargs) -> tuple[dict, dict, dict]:
    from adapters import _raw_adapter

    off = _contract(_run(graph, **run_kwargs))
    get_governor().replace(FlowState(enabled=True, epoch=1))
    _install_adapter(monkeypatch, lambda name: FlowAdapter(_raw_adapter(name)))
    on = _contract(_run(graph, **run_kwargs))
    _install_adapter(monkeypatch, lambda name: _AdversarialFlowAdapter(_raw_adapter(name)))
    adversarial = _contract(_run(graph, **run_kwargs))
    return off, on, adversarial


def test_flow_off_on_and_adversarial_adapter_keep_the_same_engine_contract(monkeypatch: pytest.MonkeyPatch) -> None:
    off, on, adversarial = _contracts_off_on_adversarial(monkeypatch, _graph())
    assert on == off
    assert adversarial == off
    assert off["status"] == STATUS_COMPLETE
    assert off["done"] == ["in", "work", "gate", "out"]


def test_gate_retry_contract_holds_under_flow_adapter_and_adversary(monkeypatch: pytest.MonkeyPatch) -> None:
    off, on, adversarial = _contracts_off_on_adversarial(monkeypatch, _gate_loop_graph())
    assert on == off == adversarial
    assert len(off["retries"]) == 2


def test_operator_stop_contract_holds_under_flow_adapter_and_adversary(monkeypatch: pytest.MonkeyPatch) -> None:
    off, on, adversarial = _contracts_off_on_adversarial(monkeypatch, _graph(), stop_first=True)
    assert on == off == adversarial
    assert off["status"] == STATUS_STOPPED


def test_hitl_approve_contract_holds_under_flow_adapter_and_adversary(monkeypatch: pytest.MonkeyPatch) -> None:
    graph = {
        "nodes": [
            {"id": "in", "type": "input", "data": {"prompt": "go"}},
            {"id": "ask", "type": "hitl", "data": {"label": "Approve?"}},
            {"id": "out", "type": "output", "data": {"label": "Out"}},
        ],
        "edges": [{"source": "in", "target": "ask"}, {"source": "ask", "target": "out"}],
    }

    async def go(flow_advice: bool = False) -> list[tuple[str, dict]]:
        control = RunControl("hitl-flow")
        chunks: list[str] = []

        async def release_soon():
            for _ in range(200):
                await asyncio.sleep(0)
                if control.phase == "awaiting_human":
                    control.decision = {"decision": "approve", "note": ""}
                    control.release()
                    return
            control.decision = {"decision": "approve", "note": ""}
            control.release()

        task = asyncio.create_task(release_soon())
        async for c in execute_harness(graph, execution_mode="mock", control=control, run_id="hitl-flow", flow_advice=flow_advice):
            chunks.append(c)
        await task
        return _events(chunks)

    off = _contract(asyncio.run(go()))
    get_governor().replace(FlowState(enabled=True, epoch=1))
    from adapters import _raw_adapter

    _install_adapter(monkeypatch, lambda name: FlowAdapter(_raw_adapter(name)))
    on = _contract(asyncio.run(go()))
    _install_adapter(monkeypatch, lambda name: _AdversarialFlowAdapter(_raw_adapter(name)))
    adversarial = _contract(asyncio.run(go()))
    assert on == off == adversarial
    assert off["hitl_pauses"] == ["ask"]
    assert off["hitl_resolved"] == [("ask", "approve")]
    assert off["status"] == STATUS_COMPLETE
