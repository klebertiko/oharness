"""Layer A preamble: paraphrases, banned phrases, once-only, mid-run toggle (ADR 0066 S2)."""
from __future__ import annotations

import asyncio
from dataclasses import replace

import httpx
import pytest

from adapters.base import AdapterConfig, AdapterResult, AgentAdapter
from adapters.cli_claude import ClaudeCliAdapter
from adapters.cli_codex import CodexCliAdapter
from adapters.cli_cursor import CursorCliAdapter
from adapters.cli_shared import CliRunResult
from adapters.openai_compatible import OpenAICompatibleAdapter
from flow.adapter import FlowAdapter, apply_flow_to_config
from flow.governor import FlowState, get_governor, reset_governor_for_tests
from flow.preamble import (
    BANNED_PHRASES,
    PARAPHRASES,
    PREAMBLE_MARKER,
    PREAMBLE_VERSION,
    REQUIRED_PHRASES,
    choose_preamble,
    reset_preamble_for_tests,
    set_paraphrase_index,
)


@pytest.fixture(autouse=True)
def _clean():
    reset_governor_for_tests()
    reset_preamble_for_tests()
    yield
    reset_governor_for_tests()
    reset_preamble_for_tests()


def test_at_least_three_paraphrases_share_the_marker_and_version() -> None:
    assert len(PARAPHRASES) >= 3
    for i, text in enumerate(PARAPHRASES):
        choice = choose_preamble(i)
        assert choice.version == PREAMBLE_VERSION
        assert choice.index == i
        assert PREAMBLE_MARKER in choice.text
        assert choice.layers == ("A",)
        assert text == choice.text


def test_banned_phrases_never_appear_and_required_guards_stay() -> None:
    for text in PARAPHRASES:
        lowered = text.lower()
        for banned in BANNED_PHRASES:
            assert banned not in lowered, f"banned {banned!r} in paraphrase"
        for required in REQUIRED_PHRASES:
            assert required in lowered, f"missing {required!r}"


def test_apply_is_idempotent_after_broker_style_replace() -> None:
    get_governor().replace(FlowState(enabled=True, epoch=1))
    state = FlowState(enabled=True, epoch=1)
    first = apply_flow_to_config(AdapterConfig(adapter="mock", model="m", system_prompt="base"), state)
    # Broker appends tool rules after FlowAdapter prepared the config.
    brokered = replace(first, system_prompt=first.system_prompt + "\nTOOL_DATA_RULE")
    second = apply_flow_to_config(brokered, state)
    assert second.system_prompt.count(PREAMBLE_MARKER) == 1
    assert second.system_prompt.endswith("TOOL_DATA_RULE")


def test_subagent_style_full_replace_gets_preamble_once() -> None:
    state = FlowState(enabled=True, epoch=1)
    sub = apply_flow_to_config(
        AdapterConfig(adapter="mock", model="m", system_prompt="SUBAGENT_PROMPT only"),
        state,
    )
    assert sub.system_prompt.count(PREAMBLE_MARKER) == 1
    assert "SUBAGENT_PROMPT only" in sub.system_prompt


def test_mid_run_toggle_applies_on_the_next_call() -> None:
    inner_prompts: list[str] = []

    class Inner(AgentAdapter):
        async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
            inner_prompts.append(config.system_prompt)
            return AdapterResult(content="ok")

        async def stream(self, prompt: str, config: AdapterConfig):
            yield "ok"

    adapter = FlowAdapter(Inner())
    get_governor().replace(FlowState(enabled=False, epoch=0))
    asyncio.run(adapter.invoke("a", AdapterConfig(adapter="mock", model="m", system_prompt="base")))
    get_governor().replace(FlowState(enabled=True, epoch=1))
    asyncio.run(adapter.invoke("b", AdapterConfig(adapter="mock", model="m", system_prompt="base")))
    assert PREAMBLE_MARKER not in inner_prompts[0]
    assert PREAMBLE_MARKER in inner_prompts[1]


def test_paraphrase_index_is_exposed_for_measurement() -> None:
    assert set_paraphrase_index(2) == 2
    choice = choose_preamble()
    assert choice.index == 2
    assert choice.version == PREAMBLE_VERSION
    assert choice.text == PARAPHRASES[2]


def test_mock_adapter_receives_preamble_when_flow_is_on() -> None:
    seen: list[str] = []

    class Inner(AgentAdapter):
        async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
            seen.append(config.system_prompt)
            return AdapterResult(content="ok")

        async def stream(self, prompt: str, config: AdapterConfig):
            yield "ok"

    adapter = FlowAdapter(Inner())
    get_governor().replace(FlowState(enabled=True, epoch=1))
    asyncio.run(adapter.invoke("hi", AdapterConfig(adapter="mock", model="m", system_prompt="rules")))
    get_governor().replace(FlowState(enabled=False, epoch=2))
    asyncio.run(adapter.invoke("hi", AdapterConfig(adapter="mock", model="m", system_prompt="rules")))
    assert PREAMBLE_MARKER in seen[0] and seen[0].startswith("rules")
    assert seen[1] == "rules"


def test_openai_compatible_system_message_carries_preamble() -> None:
    import json

    captured: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode())
        system = next(m["content"] for m in payload["messages"] if m["role"] == "system")
        captured["seen"] = system
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "ok"}}], "usage": {"total_tokens": 1}},
        )

    adapter = FlowAdapter(OpenAICompatibleAdapter(transport=httpx.MockTransport(handler)))
    cfg = AdapterConfig(
        adapter="openai",
        model="m",
        endpoint="http://example.test/v1",
        api_key="k",
        system_prompt="base",
    )
    get_governor().replace(FlowState(enabled=True, epoch=1))
    asyncio.run(adapter.invoke("hi", cfg))
    assert PREAMBLE_MARKER in captured["seen"]
    get_governor().replace(FlowState(enabled=False, epoch=2))
    asyncio.run(adapter.invoke("hi", cfg))
    assert captured["seen"] == "base"


def test_claude_cli_gets_preamble_in_system_prompt_flag(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("adapters.cli_claude.find_cli", lambda name: "/usr/local/bin/claude")
    captured: dict = {}

    async def fake_runner(argv, *, cwd, env, timeout, stdin=None):
        captured["argv"] = argv
        return CliRunResult(returncode=0, stdout='{"result":"ok","usage":{"input_tokens":1,"output_tokens":1}}', stderr="")

    adapter = FlowAdapter(ClaudeCliAdapter(runner=fake_runner))
    cfg = AdapterConfig(adapter="claude", model="", system_prompt="base")
    get_governor().replace(FlowState(enabled=True, epoch=1))
    asyncio.run(adapter.invoke("hi", cfg))
    assert "--system-prompt" in captured["argv"]
    prompt_flag = captured["argv"][captured["argv"].index("--system-prompt") + 1]
    assert PREAMBLE_MARKER in prompt_flag and prompt_flag.startswith("base")


def test_codex_cli_stdin_includes_preamble_once(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("adapters.cli_codex.is_windows", lambda: True)
    monkeypatch.setattr("adapters.cli_codex.find_cli", lambda name: "/usr/local/bin/codex")
    captured: dict = {}

    async def fake_runner(argv, *, cwd, env, timeout, stdin=None):
        captured["stdin"] = stdin
        lines = [__import__("json").dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "ok"}})]
        return CliRunResult(returncode=0, stdout="\n".join(lines), stderr="")

    adapter = FlowAdapter(CodexCliAdapter(runner=fake_runner))
    cfg = AdapterConfig(adapter="codex", model="", system_prompt="base")
    get_governor().replace(FlowState(enabled=True, epoch=1))
    asyncio.run(adapter.invoke("user says hi", cfg))
    assert captured["stdin"].count(PREAMBLE_MARKER) == 1
    assert captured["stdin"].startswith("base")


def test_cursor_cli_gets_preamble(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("adapters.cli_cursor.find_cli", lambda name: "/usr/local/bin/cursor-agent")
    monkeypatch.setattr("adapters.cli_cursor.is_windows", lambda: False)
    captured: dict = {}

    async def fake_runner(argv, *, cwd, env, timeout, stdin=None):
        captured["argv"] = argv
        captured["stdin"] = stdin
        return CliRunResult(returncode=0, stdout='{"result":"ok"}', stderr="")

    adapter = FlowAdapter(CursorCliAdapter(runner=fake_runner))
    cfg = AdapterConfig(adapter="cursor", model="", system_prompt="base")
    get_governor().replace(FlowState(enabled=True, epoch=1))
    asyncio.run(adapter.invoke("hi", cfg))
    assert captured["stdin"].count(PREAMBLE_MARKER) == 1
    assert captured["stdin"].startswith("base")
    get_governor().replace(FlowState(enabled=False, epoch=2))
    asyncio.run(adapter.invoke("hi", cfg))
    assert PREAMBLE_MARKER not in captured["stdin"]
    assert captured["stdin"].startswith("base")
