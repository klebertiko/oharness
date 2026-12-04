"""#301: HTTP adapters emit documented reasoning fields as ``reason`` events."""
from __future__ import annotations

import asyncio
from pathlib import Path

import httpx

from adapters.anthropic_gateway import AnthropicGatewayAdapter
from adapters.base import AdapterConfig
from adapters.openai_compatible import OpenAICompatibleAdapter

FIXTURES = Path(__file__).parent / "fixtures" / "openai_sse"
ANTHROPIC_FIXTURES = Path(__file__).parent / "fixtures" / "anthropic_sse"


def _sse_response(path: Path) -> httpx.Response:
    return httpx.Response(
        200,
        text=path.read_text(encoding="utf-8"),
        headers={"content-type": "text/event-stream"},
    )


def _openai_events(fixture: str) -> list[dict]:
    body = FIXTURES / fixture

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/chat/completions")
        return _sse_response(body)

    adapter = OpenAICompatibleAdapter(transport=httpx.MockTransport(handler))
    config = AdapterConfig(adapter="openai", model="m", endpoint="http://fake/v1", api_key="")

    async def go() -> list[dict]:
        return [event async for event in adapter.stream_events("hi", config)]

    return asyncio.run(go())


def test_deepseek_reasoning_content_becomes_reason_events() -> None:
    # DeepSeek Chat Completions streaming: choices[].delta.reasoning_content
    # https://api-docs.deepseek.com/api/create-chat-completion/
    events = _openai_events("deepseek_reasoning.sse")
    reasons = [e["text"] for e in events if e["kind"] == "reason"]
    texts = [e["text"] for e in events if e["kind"] == "text"]
    assert reasons == ["First I compare the magnitudes.", " Then I answer."]
    assert texts == ["9.11 is greater."]
    assert [e["tokens"] for e in events if e["kind"] == "usage"] == [18]


def test_openrouter_reasoning_field_becomes_reason_events() -> None:
    # OpenRouter Chat Completions streaming: choices[].delta.reasoning
    # https://openrouter.ai/docs/guides/best-practices/reasoning-tokens
    events = _openai_events("openrouter_reasoning.sse")
    assert [e["text"] for e in events if e["kind"] == "reason"] == ["Checking the constraints."]
    assert [e["text"] for e in events if e["kind"] == "text"] == ["Done."]


def test_ollama_reasoning_field_becomes_reason_events() -> None:
    # Ollama OpenAI-compat Delta.Reasoning → JSON ``reasoning``
    # https://github.com/ollama/ollama/blob/main/openai/openai.go
    events = _openai_events("ollama_reasoning.sse")
    assert [e["text"] for e in events if e["kind"] == "reason"] == ["Step one."]
    assert [e["text"] for e in events if e["kind"] == "text"] == ["42"]


def test_reason_and_text_events_redact_secrets() -> None:
    events = _openai_events("reasoning_with_secret.sse")
    reasons = [e["text"] for e in events if e["kind"] == "reason"]
    texts = [e["text"] for e in events if e["kind"] == "text"]
    # The secret ends the delta, so it is resolved when the block ends; what
    # the UI receives joined is what matters, not how it was chunked.
    reason, text = "".join(reasons), "".join(texts)
    assert "[redacted:" in reason and "sk-" not in reason
    assert "[redacted:" in text and "sk-" not in text


def test_without_reasoning_fields_no_reason_is_invented() -> None:
    body = 'data: {"choices":[{"delta":{"content":"only text"}}]}\n\ndata: [DONE]\n\n'

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    adapter = OpenAICompatibleAdapter(transport=httpx.MockTransport(handler))
    config = AdapterConfig(adapter="openai", model="m", endpoint="http://fake/v1", api_key="")

    async def go() -> list[dict]:
        return [e async for e in adapter.stream_events("hi", config)]

    events = asyncio.run(go())
    assert not [e for e in events if e["kind"] == "reason"]
    # a trailing "t" could start `token=`, so it may arrive with the block flush
    assert "".join(e["text"] for e in events if e["kind"] == "text") == "only text"


def test_anthropic_gateway_emits_thinking_delta_as_reason() -> None:
    # Anthropic Messages streaming: content_block_delta / thinking_delta
    # https://platform.claude.com/docs/en/build-with-claude/extended-thinking
    fixture = ANTHROPIC_FIXTURES / "thinking_stream.sse"

    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url).endswith("/v1/messages")
        return httpx.Response(
            200,
            text=fixture.read_text(encoding="utf-8"),
            headers={"content-type": "text/event-stream"},
        )

    adapter = AnthropicGatewayAdapter(transport=httpx.MockTransport(handler))
    config = AdapterConfig(
        adapter="anthropic_gateway",
        model="claude-test",
        endpoint="http://fake",
        api_key="ak-test",
    )

    async def go() -> list[dict]:
        return [e async for e in adapter.stream_events("gcd?", config)]

    events = asyncio.run(go())
    assert [e["text"] for e in events if e["kind"] == "reason"] == [
        "I will use the Euclidean algorithm."
    ]
    assert [e["text"] for e in events if e["kind"] == "text"] == ["The GCD is 21."]
    assert any(e["kind"] == "usage" and e["tokens"] == 21 for e in events)
