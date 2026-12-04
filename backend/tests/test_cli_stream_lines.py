"""#302: stream_cli_stdout_lines yields lines live through run_cli's single spawn."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

from adapters.cli_shared import CliRunResult, scrub_env, stream_cli_stdout_lines


async def _collect(code: str, **kw) -> tuple[list[str], CliRunResult]:
    lines: list[str] = []
    final: CliRunResult | None = None
    timeout = kw.pop("timeout", 30)
    async for item in stream_cli_stdout_lines(
        [sys.executable, "-c", code], cwd=Path.cwd(), env=scrub_env(), timeout=timeout, **kw
    ):
        if isinstance(item, CliRunResult):
            final = item
        else:
            lines.append(item)
    assert final is not None
    return lines, final


def test_lines_arrive_then_the_final_result():
    lines, final = asyncio.run(_collect("print('a'); print('b'); print('c', end='')"))
    assert lines == ["a", "b", "c"]
    assert final.returncode == 0 and not final.truncated and not final.timed_out
    assert final.stdout.replace("\r", "") == "a\nb\nc\n"


def test_oversize_line_is_skipped_and_flagged():
    lines, final = asyncio.run(_collect("print('x' * 500); print('ok')", max_line_bytes=100))
    assert lines == ["ok"]
    assert final.truncated


def test_total_cap_drops_later_lines_but_keeps_draining():
    lines, final = asyncio.run(_collect("[print('y' * 10) for _ in range(50)]", max_stream_bytes=40))
    assert lines == ["y" * 10] * 3
    assert final.truncated and final.returncode == 0


def test_timeout_kills_the_child():
    lines, final = asyncio.run(_collect("import time; print('first', flush=True); time.sleep(30)", timeout=3))
    assert lines == ["first"]
    assert final.timed_out


def test_closing_early_cancels_the_run():
    async def run() -> None:
        agen = stream_cli_stdout_lines(
            [sys.executable, "-c", "import time; print('one', flush=True); time.sleep(30)"],
            cwd=Path.cwd(),
            env=scrub_env(),
            timeout=30,
        )
        assert await agen.__anext__() == "one"
        await asyncio.wait_for(agen.aclose(), timeout=10)

    asyncio.run(run())
