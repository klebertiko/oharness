"""Hardening for cli_shared / cli_cursor: #455 byte cap, #456 PATH-only find_cli,
#458 scrubbed taskkill env, #460 WSL cursor-agent presence check.
"""
from __future__ import annotations

import asyncio
import os
import stat
import sys
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest

from adapters.cli_shared import (
    MAX_STREAM_BYTES,
    run_cli,
    scrub_env,
)


# ── #455 run_cli stream cap ───────────────────────────────────────────────────


def test_run_cli_small_output_unchanged(tmp_path: Path) -> None:
    script = tmp_path / "small.py"
    script.write_text("import sys; sys.stdout.write('hello'); sys.stderr.write('err')\n", encoding="utf-8")

    async def go():
        return await run_cli(
            [sys.executable, str(script)],
            cwd=tmp_path,
            env=scrub_env(),
            timeout=10,
        )

    result = asyncio.run(go())
    assert result.returncode == 0
    assert result.stdout == "hello"
    assert result.stderr == "err"
    assert result.truncated is False


def test_run_cli_caps_large_stdout_without_deadlock(tmp_path: Path) -> None:
    # Child writes more than the cap; reader must drain and finish (no pipe deadlock).
    cap = 64 * 1024
    script = tmp_path / "big.py"
    script.write_text(
        "import sys\n"
        f"sys.stdout.buffer.write(b'A' * {cap + 50_000})\n"
        "sys.stdout.buffer.flush()\n"
        "sys.stderr.buffer.write(b'B' * 100)\n"
        "sys.stderr.buffer.flush()\n",
        encoding="utf-8",
    )

    async def go():
        return await run_cli(
            [sys.executable, str(script)],
            cwd=tmp_path,
            env=scrub_env(),
            timeout=30,
            max_stream_bytes=cap,
        )

    result = asyncio.run(go())
    assert result.returncode == 0
    assert result.truncated is True
    assert len(result.stdout.encode("utf-8")) == cap
    assert result.stdout == "A" * cap
    assert result.stderr == "B" * 100
    assert MAX_STREAM_BYTES == 1 * 1024 * 1024
