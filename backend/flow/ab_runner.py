"""Flow A/B runner (ADR 0066 S8 / #365): paired arms, paraphrases, dry mode on `mock`.

Each task runs in every arm (off · A · A+B) inside one block, with the arms in a
random order per block; blocks repeat per repetition and per preamble
paraphrase. Only the Flow state changes between arms: the harness, provider,
model, permissions, tools and ceilings are the same deep copy. The arm is
checked against the run's own `flow_mode` event, not against the operator.

The report holds paired differences against the `off` arm with bootstrap
intervals, per model and per paraphrase. A dry run (every agent on `mock`)
only proves the pipeline: its numbers are not a result and the report says so.
"""
from __future__ import annotations

import asyncio
import copy
import json
import random
import shutil
import tempfile
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from statistics import mean
from typing import Any, Awaitable, Callable, Iterable

from flow.governor import FlowState, current_state, get_governor
from flow.layers import FLOW_LAYERS_A, FLOW_LAYERS_AB, FLOW_LAYERS_OFF, get_flow_layers, set_flow_layers
from flow.preamble import PREAMBLE_VERSION, active_paraphrase_index, paraphrase_count, set_paraphrase_index

ARMS: tuple[str, ...] = (FLOW_LAYERS_OFF, FLOW_LAYERS_A, FLOW_LAYERS_AB)
BASELINE = FLOW_LAYERS_OFF
METRICS: tuple[str, ...] = ("tokens", "duration_s", "gate_retries", "contradicted_claims")


@dataclass(frozen=True)
class Task:
    id: str
    harness: dict
    model: str = ""
    execution_mode: str = "live"
    workspace: str | None = None  # copied fresh for every trial when set


@dataclass(frozen=True)
class Trial:
    task_id: str
    block: int
    rep: int
    paraphrase: int
    arm: str
    position: int  # order of this arm inside its block


@dataclass
class TrialResult:
    trial: Trial
    model: str
    status: str = ""
    tokens: int | None = None
    duration_s: float | None = None
    engine_elapsed_s: float | None = None
    gate_retries: int = 0
    contradicted_claims: int = 0
    flow_on: bool | None = None
    flow_layers: list[str] = field(default_factory=list)
    arm_confirmed: bool = False
    error: str | None = None

    def row(self) -> dict:
        out = asdict(self)
        out.update(out.pop("trial"))
        return out


def load_tasks(path: Path) -> list[Task]:
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    items = raw.get("tasks", raw) if isinstance(raw, dict) else raw
    tasks = []
    for item in items:
        tasks.append(Task(
            id=str(item["id"]),
            harness=item["harness"],
            model=str(item.get("model") or ""),
            execution_mode=str(item.get("execution_mode") or "live"),
            workspace=item.get("workspace"),
        ))
    if len({t.id for t in tasks}) != len(tasks):
        raise ValueError("task ids must be unique")
    return tasks


def build_schedule(
    tasks: Iterable[Task], *, arms: Iterable[str] = ARMS, reps: int = 1,
    paraphrases: Iterable[int] = (0,), seed: int = 0,
) -> list[Trial]:
    """Paired blocks (task × rep × paraphrase), every arm once per block, random order."""
    arm_list = list(arms)
    if BASELINE not in arm_list:
        raise ValueError("the off arm is the baseline and must be present")
    rng = random.Random(seed)
    blocks: list[tuple[str, int, int]] = [
        (t.id, rep, p) for t in tasks for rep in range(reps) for p in paraphrases
    ]
    rng.shuffle(blocks)
    schedule: list[Trial] = []
    for b, (task_id, rep, p) in enumerate(blocks):
        order = arm_list[:]
        rng.shuffle(order)
        schedule.extend(Trial(task_id, b, rep, p, arm, i) for i, arm in enumerate(order))
    return schedule


def dry_harness(harness: dict) -> dict:
    """Same graph with every agent on the offline `mock` adapter (no provider call)."""
    out = copy.deepcopy(harness)
    for node in out.get("nodes", []):
        data = node.get("data")
        if isinstance(data, dict) and "adapter" in data:
            data["adapter"] = "mock"
    return out


def _parse(chunks: list[str]) -> list[tuple[str, dict]]:
    events = []
    for chunk in chunks:
        if not chunk.startswith("event: "):
            continue
        name, _, rest = chunk.partition("\n")
        try:
            data = json.loads(rest.strip().removeprefix("data: "))
        except json.JSONDecodeError:
            data = {}
        events.append((name.removeprefix("event: ").strip(), data if isinstance(data, dict) else {}))
    return events


def expected_layers(arm: str) -> tuple[str, ...]:
    return {FLOW_LAYERS_OFF: (), FLOW_LAYERS_A: ("A",), FLOW_LAYERS_AB: ("A", "B")}[arm]


def summarize_events(events: list[tuple[str, dict]], arm: str) -> dict:
    """Metrics and guards read from the run's own events."""
    done = next((d for n, d in events if n == "harness_done"), {})
    modes = [d for n, d in events if n == "flow_mode"]
    first = modes[0] if modes else {}
    layers = [str(x) for x in first.get("layers") or []]
    on = first.get("on") if modes else None
    want = expected_layers(arm)
    # B only applies when the call site had a goal; A must always be there when on.
    confirmed = (on is False and arm == FLOW_LAYERS_OFF) or (
        bool(on) and arm != FLOW_LAYERS_OFF and layers[:1] == ["A"] and set(layers) <= set(want)
    )
    retries = sum(1 for n, _ in events if n == "gate_retry")
    tokens = done.get("total_tokens")
    elapsed = done.get("elapsed_ms")
    status = str(done.get("status") or "")
    return {
        "status": status,
        "tokens": int(tokens) if isinstance(tokens, (int, float)) else None,
        "engine_elapsed_s": round(float(elapsed) / 1000, 6) if isinstance(elapsed, (int, float)) else None,
        "gate_retries": retries,
        # Each Gate `fail` is an answer handed on as done that the check rejected;
        # past the retry cap the run ends in error after its last retry.
        "contradicted_claims": retries + (1 if status == "error" and retries > 0 else 0),
        "flow_on": on,
        "flow_layers": layers,
        "arm_confirmed": confirmed,
    }


Executor = Callable[[dict, str, str, str | None], Awaitable[list[str]]]


async def engine_executor(harness: dict, execution_mode: str, run_id: str, cwd: str | None) -> list[str]:
    from engine import RunControl, execute_harness

    control = RunControl(run_id)
    chunks: list[str] = []
    async for chunk in execute_harness(harness, execution_mode=execution_mode, control=control, run_id=run_id, cwd=cwd):
        chunks.append(chunk)
        if chunk.startswith("event: awaiting_step"):
            control.release()
    return chunks


async def run_trials(
    tasks: list[Task], schedule: list[Trial], *, dry: bool, executor: Executor = engine_executor,
    clock: Callable[[], float] = time.monotonic,
) -> list[TrialResult]:
    by_id = {t.id: t for t in tasks}
    governor = get_governor()
    saved_state, saved_layers, saved_paraphrase = current_state(), get_flow_layers(), active_paraphrase_index()
    results: list[TrialResult] = []
    try:
        for n, trial in enumerate(schedule):
            task = by_id[trial.task_id]
            harness = dry_harness(task.harness) if dry else copy.deepcopy(task.harness)
            mode = "mock" if dry else task.execution_mode
            governor.replace(FlowState(enabled=trial.arm != FLOW_LAYERS_OFF, epoch=n + 1))
            set_flow_layers(trial.arm)
            set_paraphrase_index(trial.paraphrase)
            result = TrialResult(trial=trial, model="mock" if dry else (task.model or "unknown"))
            workspace = None
            try:
                if task.workspace:
                    workspace = Path(tempfile.mkdtemp(prefix="flow-ab-"))
                    shutil.copytree(task.workspace, workspace / "w")
                started = clock()
                chunks = await executor(harness, mode, f"flow-ab-{n}", str(workspace / "w") if workspace else None)
                result.duration_s = round(clock() - started, 6)
                for key, value in summarize_events(_parse(chunks), trial.arm).items():
                    setattr(result, key, value)
            except Exception as exc:  # noqa: BLE001 — one failed trial is recorded, not fatal
                result.error = type(exc).__name__
            finally:
                if workspace is not None:
                    shutil.rmtree(workspace, ignore_errors=True)
            results.append(result)
    finally:
        governor.replace(saved_state)
        set_flow_layers(saved_layers)
        set_paraphrase_index(saved_paraphrase)
    return results


def paired_differences(results: list[TrialResult], metric: str, arm: str) -> list[float]:
    """arm − off for each block where both trials produced the metric."""
    blocks: dict[int, dict[str, TrialResult]] = {}
    for r in results:
        blocks.setdefault(r.trial.block, {})[r.trial.arm] = r
    diffs = []
    for arms in blocks.values():
        a, base = arms.get(arm), arms.get(BASELINE)
        if a is None or base is None or a.error or base.error:
            continue
        x, y = getattr(a, metric), getattr(base, metric)
        if x is None or y is None:
            continue
        diffs.append(float(x) - float(y))
    return diffs


def bootstrap_ci(values: list[float], *, seed: int = 0, n_boot: int = 2000, alpha: float = 0.05) -> tuple[float, float] | None:
    """Percentile bootstrap interval of the mean. None when there is nothing to resample."""
    if not values:
        return None
    rng = random.Random(seed)
    k = len(values)
    means = sorted(mean(rng.choice(values) for _ in range(k)) for _ in range(n_boot))
    lo = means[int((alpha / 2) * (n_boot - 1))]
    hi = means[int((1 - alpha / 2) * (n_boot - 1))]
    return (lo, hi)


def summarize_proxies(events: list[dict]) -> dict:
    """S10 export (`GET /flow/ab/events`): counts and sums only."""
    out: dict[str, Any] = {"focus_ms": 0, "switches": 0, "interruptions": {}, "wait_ms": []}
    for e in events:
        kind = e.get("kind")
        if kind == "focus_continuous":
            out["focus_ms"] += int(e.get("duration_ms") or 0)
        elif kind == "context_switch":
            out["switches"] += 1
        elif kind == "interruption":
            reason = str(e.get("reason"))
            out["interruptions"][reason] = out["interruptions"].get(reason, 0) + 1
        elif kind == "time_to_first_action":
            out["wait_ms"].append(int(e.get("wait_ms") or 0))
    return out


def _fmt(x: float | None) -> str:
    return "—" if x is None else f"{x:.4g}"


def build_report(results: list[TrialResult], meta: dict, *, seed: int = 0, proxies: dict | None = None) -> str:
    dry = bool(meta.get("dry"))
    lines = ["# Flow A/B: relatório", ""]
    if dry:
        lines += ["**Modo seco (todos os agentes no `mock`).** Valida o pipeline; os números abaixo não são resultado e não sustentam nenhuma conclusão.", ""]
    lines += ["## Execução", ""]
    for key in ("seed", "arms", "reps", "paraphrases", "preamble_version", "app_version", "tasks", "started_at"):
        lines.append(f"- {key}: `{meta.get(key, '—')}`")
    unconfirmed = sum(1 for r in results if not r.arm_confirmed and not r.error)
    errors = sum(1 for r in results if r.error)
    lines += [f"- trials: {len(results)} · com erro: {errors} · braço não confirmado pelo `flow_mode`: {unconfirmed}", ""]
    lines += ["## Guardas", "", "| modelo | braço | retries de Gate | sucesso declarado contradito | status ≠ complete |", "| --- | --- | --- | --- | --- |"]
    models = sorted({r.model for r in results})
    for model in models:
        for arm in meta.get("arms", ARMS):
            rs = [r for r in results if r.model == model and r.trial.arm == arm and not r.error]
            lines.append(f"| {model} | {arm} | {sum(r.gate_retries for r in rs)} | {sum(r.contradicted_claims for r in rs)} | {sum(1 for r in rs if r.status != 'complete')} |")
    lines += ["", "## Diferenças pareadas contra `off` (média e IC 95% por bootstrap)", ""]
    for model in models:
        paraphrases = sorted({r.trial.paraphrase for r in results if r.model == model})
        for p in paraphrases:
            subset = [r for r in results if r.model == model and r.trial.paraphrase == p]
            lines += [f"### modelo `{model}` · paráfrase {p}", "", "| braço | métrica | n | média | IC 95% |", "| --- | --- | --- | --- | --- |"]
            for arm in meta.get("arms", ARMS):
                if arm == BASELINE:
                    continue
                for metric in METRICS:
                    diffs = paired_differences(subset, metric, arm)
                    ci = bootstrap_ci(diffs, seed=seed)
                    m = mean(diffs) if diffs else None
                    ci_txt = "—" if ci is None else f"[{_fmt(ci[0])}, {_fmt(ci[1])}]"
                    lines.append(f"| {arm} | {metric} | {len(diffs)} | {_fmt(m)} | {ci_txt} |")
            lines.append("")
    lines += ["## Proxies do humano (S10)", ""]
    if proxies is None:
        lines.append("Sem exportação de proxies nesta execução.")
    else:
        waits = proxies["wait_ms"]
        lines += [
            f"- tempo contínuo em foco (soma): {proxies['focus_ms']} ms",
            f"- trocas de destino: {proxies['switches']}",
            f"- interrupções: {json.dumps(proxies['interruptions'], ensure_ascii=False)}",
            f"- tempo até a primeira ação (média): {_fmt(mean(waits) if waits else None)} ms",
        ]
    lines += ["", "A regra de decisão e a margem δ ficam em `docs/research/flow-global-measurement.md`; nada aqui as aplica sozinho."]
    return "\n".join(lines) + "\n"


def app_version(repo_root: Path) -> str:
    try:
        return str(json.loads((repo_root / "package.json").read_text(encoding="utf-8")).get("version") or "—")
    except (OSError, json.JSONDecodeError):
        return "—"


def run(
    tasks: list[Task], *, out_dir: Path, arms: list[str], reps: int, paraphrases: list[int], seed: int,
    dry: bool, repo_root: Path, proxies_path: Path | None = None, executor: Executor = engine_executor,
) -> Path:
    if any(p < 0 or p >= paraphrase_count() for p in paraphrases):
        raise ValueError(f"paraphrase index must be in 0..{paraphrase_count() - 1}")
    schedule = build_schedule(tasks, arms=arms, reps=reps, paraphrases=paraphrases, seed=seed)
    meta = {
        "dry": dry, "seed": seed, "arms": arms, "reps": reps, "paraphrases": paraphrases,
        "preamble_version": PREAMBLE_VERSION, "app_version": app_version(repo_root),
        "tasks": [t.id for t in tasks], "started_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    }
    results = asyncio.run(run_trials(tasks, schedule, dry=dry, executor=executor))
    proxies = None
    if proxies_path is not None:
        raw = json.loads(Path(proxies_path).read_text(encoding="utf-8"))
        proxies = summarize_proxies(raw.get("events", raw) if isinstance(raw, dict) else raw)
    out_dir.mkdir(parents=True, exist_ok=True)
    with (out_dir / "results.jsonl").open("w", encoding="utf-8") as fh:
        for r in results:
            fh.write(json.dumps(r.row(), ensure_ascii=False) + "\n")
    (out_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    report = out_dir / "report.md"
    report.write_text(build_report(results, meta, seed=seed, proxies=proxies), encoding="utf-8")
    return report
