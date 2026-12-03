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

from adapters import cli_cursor
from adapters.cli_shared import (
    CliRunResult,
    MAX_STREAM_BYTES,
    _kill,
    find_cli,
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


# ── #456 find_cli ignores cwd ─────────────────────────────────────────────────


def _plant_fake_cli(directory: Path, name: str = "oh-fake-cli") -> Path:
    if os.name == "nt":
        path = directory / f"{name}.exe"
        path.write_bytes(b"MZ fake")
    else:
        path = directory / name
        path.write_text("#!/bin/sh\necho ok\n", encoding="utf-8")
        path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return path


def test_find_cli_ignores_cwd_executable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    planted = _plant_fake_cli(tmp_path)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("PATH", "")
    if os.name == "nt":
        monkeypatch.setenv("PATHEXT", ".EXE;.CMD;.BAT")
    assert find_cli(planted.stem if os.name == "nt" else planted.name) is None


def test_find_cli_finds_executable_on_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    planted = _plant_fake_cli(bin_dir)
    monkeypatch.chdir(tmp_path)  # cwd must not matter
    monkeypatch.setenv("PATH", str(bin_dir))
    if os.name == "nt":
        monkeypatch.setenv("PATHEXT", ".EXE;.CMD;.BAT")
        found = find_cli(planted.stem)
    else:
        found = find_cli(planted.name)
    assert found is not None
    assert Path(found).resolve() == planted.resolve()


def test_find_cli_skips_relative_and_dot_path_entries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    planted = _plant_fake_cli(tmp_path)
    monkeypatch.chdir(tmp_path)
    # Relative PATH entries and "." must not surface the cwd plant.
    monkeypatch.setenv("PATH", os.pathsep.join([".", "", "relative-bin"]))
    if os.name == "nt":
        monkeypatch.setenv("PATHEXT", ".EXE;.CMD;.BAT")
        assert find_cli(planted.stem) is None
    else:
        assert find_cli(planted.name) is None


# ── #458 taskkill uses scrub_env ──────────────────────────────────────────────


def test_kill_taskkill_env_omits_sidecar_tokens(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("adapters.cli_shared.is_windows", lambda: True)
    monkeypatch.setenv("OH_HUMAN_TOKEN", "human-secret")
    monkeypatch.setenv("OH_SIDECAR_TOKEN", "sidecar-secret")
    monkeypatch.setenv("PATH", os.environ.get("PATH", ""))

    captured: dict = {}

    async def fake_exec(*argv, **kwargs):
        captured["argv"] = argv
        captured["env"] = kwargs.get("env")
        proc = AsyncMock()
        proc.wait = AsyncMock(return_value=0)
        return proc

    monkeypatch.setattr("asyncio.create_subprocess_exec", fake_exec)

    child = MagicMock()
    child.returncode = None
    child.pid = 4242
    child.kill = MagicMock(side_effect=ProcessLookupError)
    child.wait = AsyncMock(return_value=0)

    asyncio.run(_kill(child))

    assert captured["argv"][0] == "taskkill"
    env = captured["env"]
    assert env is not None
    assert "OH_HUMAN_TOKEN" not in env
    assert "OH_SIDECAR_TOKEN" not in env


# ── #460 WSL cursor-agent presence ────────────────────────────────────────────


@pytest.fixture(autouse=True)
def _clear_wsl_cache() -> None:
    cli_cursor._clear_wsl_prefix_cache()
    yield
    cli_cursor._clear_wsl_prefix_cache()


def test_windows_wsl_prefix_none_when_wsl_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli_cursor, "find_cli", lambda _name: None)
    assert cli_cursor._windows_wsl_prefix(force_refresh=True) is None


def test_windows_wsl_prefix_when_agent_present(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli_cursor, "find_cli", lambda name: r"C:\Windows\System32\wsl.exe")
    monkeypatch.setenv("OHARNESS_CURSOR_WSL_DISTRO", "Ubuntu-24.04")
    monkeypatch.setenv("OHARNESS_CURSOR_WSL_HOME", "/home/dev")
    monkeypatch.setattr(cli_cursor, "_cursor_present_in_wsl", lambda *_a, **_k: True)
    prefix = cli_cursor._windows_wsl_prefix(force_refresh=True)
    assert prefix is not None
    assert prefix[0] == r"C:\Windows\System32\wsl.exe"
    assert prefix[1:3] == ["-d", "Ubuntu-24.04"]
    assert prefix[-1] == "/home/dev/.local/bin/cursor-agent"


def test_windows_wsl_prefix_none_when_agent_absent(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli_cursor, "find_cli", lambda name: r"C:\Windows\System32\wsl.exe")
    monkeypatch.setenv("OHARNESS_CURSOR_WSL_DISTRO", "Ubuntu-24.04")
    monkeypatch.setenv("OHARNESS_CURSOR_WSL_HOME", "/home/dev")
    monkeypatch.setattr(cli_cursor, "_cursor_present_in_wsl", lambda *_a, **_k: False)
    assert cli_cursor._windows_wsl_prefix(force_refresh=True) is None


def test_windows_wsl_prefix_rejects_unsafe_distro(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli_cursor, "find_cli", lambda name: r"C:\Windows\System32\wsl.exe")
    monkeypatch.setenv("OHARNESS_CURSOR_WSL_DISTRO", "Ubuntu; rm -rf /")
    monkeypatch.setenv("OHARNESS_CURSOR_WSL_HOME", "/home/dev")
    monkeypatch.setattr(cli_cursor, "_cursor_present_in_wsl", lambda *_a, **_k: True)
    assert cli_cursor._windows_wsl_prefix(force_refresh=True) is None


def _fake_probe(result: CliRunResult, seen: list[list[str]] | None = None):
    async def fake(argv, *, cwd, env, timeout, stdin=None, **_k):
        if seen is not None:
            seen.append(list(argv))
        assert "GITHUB_TOKEN" not in env
        return result

    return fake


def test_cursor_present_in_wsl_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        cli_cursor, "run_cli", _fake_probe(CliRunResult(returncode=-1, stdout="", stderr="", timed_out=True))
    )
    assert cli_cursor._cursor_present_in_wsl("wsl", "Ubuntu-24.04", "/home/x/.local/bin/cursor-agent") is False


def test_cursor_present_in_wsl_ok(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[list[str]] = []
    monkeypatch.setattr(cli_cursor, "run_cli", _fake_probe(CliRunResult(returncode=0, stdout="", stderr=""), seen))
    assert cli_cursor._cursor_present_in_wsl("wsl", "Ubuntu-24.04", "/home/x/.local/bin/cursor-agent") is True
    assert seen == [["wsl", "-d", "Ubuntu-24.04", "--", "test", "-x", "/home/x/.local/bin/cursor-agent"]]


def test_cursor_present_in_wsl_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli_cursor, "run_cli", _fake_probe(CliRunResult(returncode=1, stdout="", stderr="")))
    assert cli_cursor._cursor_present_in_wsl("wsl", "Ubuntu-24.04", "/home/x/.local/bin/cursor-agent") is False


def test_cursor_present_in_wsl_spawn_error(monkeypatch: pytest.MonkeyPatch) -> None:
    async def boom(*_a, **_k):
        raise FileNotFoundError("wsl")

    monkeypatch.setattr(cli_cursor, "run_cli", boom)
    assert cli_cursor._cursor_present_in_wsl("wsl", "Ubuntu-24.04", "/home/x/.local/bin/cursor-agent") is False


def test_cursor_present_in_wsl_works_inside_a_running_loop(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli_cursor, "run_cli", _fake_probe(CliRunResult(returncode=0, stdout="", stderr="")))

    async def inside() -> bool:
        return cli_cursor._cursor_present_in_wsl("wsl", "Ubuntu-24.04", "/home/x/.local/bin/cursor-agent")

    assert asyncio.run(inside()) is True


def test_run_cli_timeout_covers_a_child_that_never_reads_stdin(tmp_path: Path) -> None:
    # A large prompt to a child that sleeps without reading stdin fills the pipe;
    # the stdin write must sit under the timeout instead of hanging run_cli.
    script = tmp_path / "noread.py"
    script.write_text("import time; time.sleep(30)\n", encoding="utf-8")

    async def go():
        return await run_cli(
            [sys.executable, str(script)],
            cwd=tmp_path,
            env=scrub_env(),
            timeout=2,
            stdin="x" * (4 * 1024 * 1024),
        )

    result = asyncio.run(asyncio.wait_for(go(), timeout=20))
    assert result.timed_out is True
    assert result.returncode == -1


def test_run_cli_child_exiting_before_reading_stdin_is_not_an_error(tmp_path: Path) -> None:
    script = tmp_path / "early.py"
    script.write_text("import sys; sys.stdout.write('done')\n", encoding="utf-8")

    async def go():
        return await run_cli(
            [sys.executable, str(script)],
            cwd=tmp_path,
            env=scrub_env(),
            timeout=10,
            stdin="y" * (2 * 1024 * 1024),
        )

    result = asyncio.run(go())
    assert result.returncode == 0
    assert result.stdout == "done"
    assert result.timed_out is False
