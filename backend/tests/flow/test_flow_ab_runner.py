"""S8 (#365): Flow A/B runner: pairing, statistics on synthetic data, dry mode on mock."""
from __future__ import annotations

import asyncio
import copy
import json
from collections import Counter
from pathlib import Path

import pytest

from flow.ab_runner import (
    ARMS,
    Task,
    TrialResult,
    Trial,
    bootstrap_ci,
    build_report,
    build_schedule,
    dry_harness,
    load_tasks,
    paired_differences,
    run,
    run_trials,
    summarize_proxies,
)
from flow.governor import FlowState, current_state, reset_governor_for_tests
from flow.layers import get_flow_layers, reset_layers_for_tests
from flow.preamble import active_paraphrase_index, reset_preamble_for_tests

REPO = Path(__file__).resolve().parents[3]
CORPUS = REPO / "docs" / "research" / "flow-global-ab" / "corpus-seco.json"


@pytest.fixture(autouse=True)
def _clean_flow_state():
    reset_governor_for_tests()
    reset_layers_for_tests()
    reset_preamble_for_tests()
    yield
    reset_governor_for_tests()
    reset_layers_for_tests()
    reset_preamble_for_tests()


def _tasks() -> list[Task]:
    return load_tasks(CORPUS)


def test_schedule_is_paired_and_seeded():
    tasks = _tasks()
    a = build_schedule(tasks, reps=2, paraphrases=[0, 1, 2], seed=7)
    b = build_schedule(tasks, reps=2, paraphrases=[0, 1, 2], seed=7)
    c = build_schedule(tasks, reps=2, paraphrases=[0, 1, 2], seed=8)
    assert a == b and a != c
    assert len(a) == len(tasks) * 2 * 3 * len(ARMS)
    blocks: dict[int, list[Trial]] = {}
    for t in a:
        blocks.setdefault(t.block, []).append(t)
    for trials in blocks.values():
        assert sorted(t.arm for t in trials) == sorted(ARMS)  # every arm once per block
        assert len({(t.task_id, t.rep, t.paraphrase) for t in trials}) == 1
    orders = Counter(tuple(t.arm for t in trials) for trials in blocks.values())
    assert len(orders) > 1  # the arm order is randomised, not fixed


def test_schedule_requires_the_off_baseline():
    with pytest.raises(ValueError):
        build_schedule(_tasks(), arms=["A", "A+B"])


def test_bootstrap_ci_on_synthetic_data():
    assert bootstrap_ci([]) is None
    assert bootstrap_ci([3.0] * 20, seed=1) == (3.0, 3.0)
    values = [float(x) for x in range(-10, 31)]  # mean 10
    lo, hi = bootstrap_ci(values, seed=1)
    assert lo < 10 < hi
    assert bootstrap_ci(values, seed=1) == (lo, hi)  # fixed seed, fixed interval
    tight = bootstrap_ci([10.0 + (i % 3 - 1) * 0.1 for i in range(60)], seed=1)
    assert tight[1] - tight[0] < hi - lo


def _result(block: int, arm: str, tokens: int | None, *, error: str | None = None) -> TrialResult:
    return TrialResult(trial=Trial("t", block, 0, 0, arm, 0), model="m", tokens=tokens, error=error, arm_confirmed=True)


def test_paired_differences_use_only_complete_blocks():
    results = [
        _result(0, "off", 100), _result(0, "A", 90),
        _result(1, "off", 100), _result(1, "A", 120),
        _result(2, "off", 100), _result(2, "A", None),        # no metric: dropped
        _result(3, "off", 100, error="X"), _result(3, "A", 1),  # failed baseline: dropped
        _result(4, "A", 50),                                     # no baseline: dropped
    ]
    assert paired_differences(results, "tokens", "A") == [-10.0, 20.0]


def test_dry_harness_puts_every_agent_on_mock_without_touching_the_input():
    task = _tasks()[0]
    before = copy.deepcopy(task.harness)
    live = copy.deepcopy(task.harness)
    live["nodes"][1]["data"]["adapter"] = "claude"
    dry = dry_harness(live)
    assert all(n["data"].get("adapter") in (None, "mock") for n in dry["nodes"])
    assert live["nodes"][1]["data"]["adapter"] == "claude"
    assert task.harness == before


def test_arms_change_only_the_flow_state():
    seen: list[tuple[str, dict, bool, str, int]] = []

    async def spy(harness, mode, run_id, cwd):
        seen.append((mode, harness, current_state().enabled, get_flow_layers(), active_paraphrase_index()))
        return []

    tasks = _tasks()[:1]
    schedule = build_schedule(tasks, paraphrases=[1], seed=3)
    asyncio.run(run_trials(tasks, schedule, dry=True, executor=spy))
    harnesses = [json.dumps(h, sort_keys=True) for _, h, *_ in seen]
    assert len(set(harnesses)) == 1  # same graph, permissions, tools and ceilings in every arm
    assert {mode for mode, *_ in seen} == {"mock"}
    by_arm = {t.arm: s for t, s in zip(schedule, seen)}
    assert by_arm["off"][2] is False and by_arm["A"][2] is True and by_arm["A+B"][2] is True
    assert by_arm["A"][3] == "A" and by_arm["A+B"][3] == "A+B"
    assert {s[4] for s in seen} == {1}
    # The runner leaves the process Flow state as it found it.
    assert current_state() == FlowState() and get_flow_layers() == "A" and active_paraphrase_index() == 0


def test_dry_run_end_to_end_on_mock(tmp_path: Path):
    report = run(
        _tasks(), out_dir=tmp_path, arms=list(ARMS), reps=1, paraphrases=[0, 2], seed=5,
        dry=True, repo_root=REPO,
    )
    rows = [json.loads(line) for line in (tmp_path / "results.jsonl").read_text(encoding="utf-8").splitlines()]
    assert len(rows) == 2 * 2 * len(ARMS)
    assert all(r["error"] is None for r in rows), [r["error"] for r in rows]
    assert all(r["arm_confirmed"] for r in rows)  # the arm is labelled by the run's own flow_mode
    assert all(r["status"] == "complete" for r in rows)
    gated = [r for r in rows if r["task_id"] == "com-gate"]
    assert all(r["gate_retries"] == 1 and r["contradicted_claims"] == 1 for r in gated)
    meta = json.loads((tmp_path / "meta.json").read_text(encoding="utf-8"))
    assert meta["dry"] is True and meta["seed"] == 5 and meta["preamble_version"]
    text = report.read_text(encoding="utf-8")
    assert "Modo seco" in text and "não são resultado" in text
    assert "### modelo `mock` · paráfrase 0" in text and "### modelo `mock` · paráfrase 2" in text


def test_report_sections_and_no_gain_language():
    results = [_result(0, "off", 100), _result(0, "A", 90), _result(0, "A+B", 95)]
    text = build_report(results, {"dry": False, "arms": list(ARMS), "seed": 0}, seed=0)
    for section in ("## Execução", "## Guardas", "## Diferenças pareadas", "## Proxies do humano"):
        assert section in text
    lowered = text.lower()
    for claim in ("ganho de", "melhora de", "% mais rápido", "% menos tokens"):
        assert claim not in lowered


def test_proxy_summary_counts_without_content():
    events = [
        {"kind": "focus_continuous", "at": 1, "duration_ms": 1500, "destination": "chats"},
        {"kind": "focus_continuous", "at": 2, "duration_ms": 500, "destination": "studio"},
        {"kind": "context_switch", "at": 2, "from": "chats", "to": "studio"},
        {"kind": "interruption", "at": 3, "reason": "deferred_notice"},
        {"kind": "interruption", "at": 4, "reason": "operator_stop"},
        {"kind": "time_to_first_action", "at": 5, "wait_ms": 800},
    ]
    assert summarize_proxies(events) == {
        "focus_ms": 2000, "switches": 1,
        "interruptions": {"deferred_notice": 1, "operator_stop": 1}, "wait_ms": [800],
    }


def test_cli_dry_run(tmp_path: Path):
    import runpy

    cli = runpy.run_path(str(REPO / "scripts" / "flow_ab.py"), run_name="flow_ab_cli")
    assert cli["main"](["--tasks", str(CORPUS), "--out", str(tmp_path), "--dry-run", "--paraphrases", "0", "--seed", "1"]) == 0
    assert (tmp_path / "report.md").is_file()
