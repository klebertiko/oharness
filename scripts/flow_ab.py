#!/usr/bin/env python3
"""Flow A/B runner (ADR 0066 S8, #365).

Dry mode (every agent on the offline `mock` adapter, no provider call):
    backend/.venv/Scripts/python scripts/flow_ab.py --tasks docs/research/flow-global-ab/corpus-seco.json \
        --out .flow-ab/seco --dry-run

A real run (S9) needs the budget, corpus, margin and reviewer agreed first; see
docs/research/flow-global-measurement.md. This script never writes a gain number
by itself: it writes what it measured, and a dry run says it is not a result.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

from flow.ab_runner import ARMS, load_tasks, run  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Paired Flow A/B runner (off · A · A+B).")
    parser.add_argument("--tasks", type=Path, required=True, help="JSON corpus: [{id, harness, model?, execution_mode?, workspace?}]")
    parser.add_argument("--out", type=Path, required=True, help="output folder (results.jsonl, meta.json, report.md)")
    parser.add_argument("--arms", default=",".join(ARMS), help="comma list; must include off")
    parser.add_argument("--reps", type=int, default=1)
    parser.add_argument("--paraphrases", default="0,1,2", help="comma list of preamble paraphrase indexes")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--dry-run", action="store_true", help="force every agent onto mock; validates the pipeline only")
    parser.add_argument("--proxies", type=Path, default=None, help="export of GET /flow/ab/events (S10), optional")
    args = parser.parse_args(argv)

    arms = [a.strip() for a in args.arms.split(",") if a.strip()]
    paraphrases = [int(p) for p in args.paraphrases.split(",") if p.strip()]
    report = run(
        load_tasks(args.tasks), out_dir=args.out, arms=arms, reps=args.reps, paraphrases=paraphrases,
        seed=args.seed, dry=args.dry_run, repo_root=REPO, proxies_path=args.proxies,
    )
    print(f"report: {report}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
