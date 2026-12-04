"""#302: Codex CLI JSONL items become live contract events (codex-cli 0.154.0)."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from adapters.base import AdapterConfig
from adapters.cli_codex import CodexCliAdapter
from adapters.cli_shared import CliRunResult, MAX_LINE_BYTES, MAX_STREAM_BYTES

FIXTURES = Path(__file__).parent / "fixtures" / "codex_jsonl"


@pytest.fixture(autouse=True)
def _stub_codex_binary(monkeypatch: pytest.MonkeyPatch) -> None:
    # stream_events builds argv before the injectable line_runner runs; keep
    # tests offline and independent of a real PATH install.
    monkeypatch.setattr("adapters.cli_codex.find_cli", lambda _name: "codex")
    monkeypatch.setattr("adapters.cli_codex.is_windows", lambda: True)


def _config() -> AdapterConfig:
    return AdapterConfig(adapter="codex", model="gpt-test", extra={})


def _lines_from(fixture: str) -> list[str]:
    text = (FIXTURES / fixture).read_text(encoding="utf-8")
    return [line for line in text.splitlines() if line.strip()]


def _streamer(lines: list[str], *, returncode: int = 0):
    async def stream_lines(argv, *, cwd, env, timeout, stdin=None, **_kwargs):
        for line in lines:
            yield line
        yield CliRunResult(returncode=returncode, stdout="\n".join(lines) + "\n", stderr="")

    return stream_lines


def _events(fixture: str, *, returncode: int = 0) -> list[dict]:
    adapter = CodexCliAdapter(line_runner=_streamer(_lines_from(fixture), returncode=returncode))

    async def go() -> list[dict]:
        return [event async for event in adapter.stream_events("do it", _config())]

    return asyncio.run(go())


def test_structured_turn_emits_command_file_reason_and_text() -> None:
    events = _events("structured_turn.jsonl")
    kinds = [e["kind"] for e in events]
    assert kinds[0] == "phase"
    assert "tool_call" in kinds and "tool_result" in kinds and "reason" in kinds and "text" in kinds

    calls = [e for e in events if e["kind"] == "tool_call"]
    results = [e for e in events if e["kind"] == "tool_result"]
    assert any(c["name"] == "command_execution" and "echo hello" in c["args"] for c in calls)
    cmd_result = next(r for r in results if r["call_id"] == "item-cmd-1")
    assert cmd_result["ok"] is True
    assert "hello" in cmd_result["result"]
    assert "exit_code=0" in cmd_result["result"]

    file_calls = [c for c in calls if c["name"] == "codex_file_change"]
    assert len(file_calls) == 1
    assert "src/app.py" in file_calls[0]["args"]
    file_result = next(r for r in results if r["call_id"] == "item-file-1")
    assert file_result["ok"] is True

    assert [e["text"] for e in events if e["kind"] == "reason"] == ["The file change looks correct."]
    assert [e["text"] for e in events if e["kind"] == "text"] == ["Updated app.py."]
    assert [e["tokens"] for e in events if e["kind"] == "usage"] == [28]


def test_malformed_and_unknown_items_are_ignored_failed_command_is_not_ok() -> None:
    events = _events("failed_command_and_noise.jsonl")
    assert not any(e.get("name") == "web_search" for e in events if e["kind"] == "tool_call")
    result = next(e for e in events if e["kind"] == "tool_result")
    assert result["ok"] is False
    assert "exit_code=1" in result["result"]
    assert "boom" in result["result"]
    assert [e["text"] for e in events if e["kind"] == "text"] == ["Command failed."]


def test_secrets_in_jsonl_fields_are_redacted() -> None:
    events = _events("secret_in_output.jsonl")
    blob = json.dumps(events)
    assert "sk-" not in blob
    assert "[redacted:openai]" in blob


def test_line_and_total_byte_caps_are_wired_to_shared_ceilings() -> None:
    seen: dict = {}
    lines = [
        json.dumps({"type": "item.completed", "item": {"id": "m", "type": "agent_message", "text": "ok"}}),
        json.dumps(
            {
                "type": "turn.completed",
                "usage": {
                    "input_tokens": 1,
                    "output_tokens": 1,
                    "cached_input_tokens": 0,
                    "reasoning_output_tokens": 0,
                },
            }
        ),
    ]

    async def stream_lines(argv, *, cwd, env, timeout, stdin=None, max_stream_bytes=0, max_line_bytes=0, **_):
        seen["max_stream_bytes"] = max_stream_bytes
        seen["max_line_bytes"] = max_line_bytes
        for line in lines:
            yield line
        yield CliRunResult(returncode=0, stdout="\n".join(lines) + "\n", stderr="")

    adapter = CodexCliAdapter(line_runner=stream_lines)

    async def go() -> list[dict]:
        return [e async for e in adapter.stream_events("x", _config())]

    events = asyncio.run(go())
    assert seen["max_stream_bytes"] == MAX_STREAM_BYTES
    assert seen["max_line_bytes"] == MAX_LINE_BYTES
    assert [e["text"] for e in events if e["kind"] == "text"] == ["ok"]
