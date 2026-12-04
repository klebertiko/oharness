"""Secrets sliced across streamed deltas must not reassemble in clear.

Every secret here is a FAKE fixture, built from pieces so no real-looking key
sits in the source. `redact()` alone is stateless: it misses a key split over
several tokens, so both HTTP adapters redact per block through StreamRedactor.
"""
from __future__ import annotations

import asyncio
import json
import random

import httpx
import pytest

from adapters.anthropic_gateway import AnthropicGatewayAdapter
from adapters.base import AdapterConfig
from adapters.openai_compatible import OpenAICompatibleAdapter
from sandbox.secrets import STREAM_HOLD_LIMIT, StreamRedactor, redact

OPENAI_KEY = "sk-" + "FAKE0TEST1" * 3
ROUTER_KEY = "sk-or-" + "fake-test-key-0123456789"
AWS_KEY = "AKIA" + "FAKE0TEST1234567"[:16]
GITHUB_KEY = "ghp_" + "FakeTest0123456789" * 2
SLACK_KEY = "xoxb-" + "0000000000-fakefixture"
ASSIGNED = "token=" + "fake0test9" * 2
QUOTED = 'api_key: "' + "fake0test9" * 2 + '"'
PEM = "-----BEGIN " + "PRIVATE KEY-----\nFAKEFIXTUREBODYONE\nFAKEFIXTUREBODYTWO\n-----END " + "PRIVATE KEY-----"
SECRETS = [OPENAI_KEY, ROUTER_KEY, AWS_KEY, GITHUB_KEY, SLACK_KEY, ASSIGNED, QUOTED, PEM]
# Fragments that must never appear in anything shown to the UI or the journal.
LEAKS = ["FAKE0TEST1FAKE", "fake-test-key", "AKIAFAKE", "FakeTest0123", "0000000000-fake",
         "fake0test9fake", "FAKEFIXTUREBODY"]


def _slice(text: str, parts: int) -> list[str]:
    size = -(-len(text) // parts)
    return [text[i:i + size] for i in range(0, len(text), size)]


def _shown(events: list[dict]) -> str:
    return "".join(e["text"] for e in events if e["kind"] in ("reason", "text"))


def _assert_masked(events: list[dict]) -> None:
    shown = _shown(events)
    for fragment in LEAKS:
        assert fragment not in shown, fragment
    assert "[redacted:" in shown


def test_the_fixtures_really_defeat_per_delta_redaction() -> None:
    # Guard on the fixtures themselves: redacting each slice alone leaks.
    for secret in SECRETS:
        pieces = _slice(secret, 4)
        assert "".join(redact(piece)[0] for piece in pieces) == secret


@pytest.mark.parametrize("secret", SECRETS)
@pytest.mark.parametrize("parts", [1, 3, 5, 9])
def test_stream_redactor_masks_whole_and_sliced_secrets(secret: str, parts: int) -> None:
    mask = StreamRedactor()
    text = "key is " + secret + " ok"
    shown = "".join(mask.feed(piece) for piece in _slice(text, parts)) + mask.flush()
    assert shown == redact(text)[0]
    assert secret not in shown


def test_stream_redactor_matches_one_shot_redaction_on_random_slices() -> None:
    rng = random.Random(20261204)
    for _ in range(600):
        text = rng.choice(["", "so ", "see tokens: "]) + rng.choice(SECRETS) + rng.choice(["", " more", ", end.\n"])
        cuts = sorted(rng.sample(range(1, len(text)), rng.randint(2, 8)))
        mask = StreamRedactor()
        pieces = [text[a:b] for a, b in zip([0, *cuts], [*cuts, len(text)])]
        shown = "".join(mask.feed(p) for p in pieces) + mask.flush()
        assert shown == redact(text)[0], pieces


def test_stream_redactor_shows_ordinary_text_without_waiting() -> None:
    mask = StreamRedactor()
    assert mask.feed("First I compare the magnitudes.") == "First I compare the magnitudes."
    assert mask.feed(" Then I answer.") == " Then I answer."
    assert mask.flush() == ""


def test_stream_redactor_fails_closed_when_the_tail_never_resolves() -> None:
    mask = StreamRedactor()
    shown = mask.feed("-----BEGIN " + "PRIVATE KEY-----\n" + "A" * (STREAM_HOLD_LIMIT + 1))
    shown += mask.feed("FAKEFIXTUREBODYTAIL") + mask.flush()
    assert "FAKEFIXTUREBODY" not in shown and "AAAA" not in shown


def _openai_events(deltas: list[dict]) -> list[dict]:
    body = "".join(f"data: {json.dumps({'choices': [{'delta': d}]})}\n\n" for d in deltas) + "data: [DONE]\n\n"

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    adapter = OpenAICompatibleAdapter(transport=httpx.MockTransport(handler))
    config = AdapterConfig(adapter="openai", model="m", endpoint="http://fake/v1", api_key="")

    async def go() -> list[dict]:
        return [e async for e in adapter.stream_events("hi", config)]

    return asyncio.run(go())


@pytest.mark.parametrize("secret", SECRETS)
@pytest.mark.parametrize("field", ["reasoning_content", "reasoning", "thinking", "content"])
@pytest.mark.parametrize("parts", [1, 4])
def test_openai_stream_masks_whole_and_sliced_secrets(secret: str, field: str, parts: int) -> None:
    pieces = _slice("the key is " + secret + " done", parts)
    events = _openai_events([{field: piece} for piece in pieces])
    _assert_masked(events)
    assert _shown(events) == redact("the key is " + secret + " done")[0]


def test_the_reported_repro_is_masked_in_both_adapters() -> None:
    # SEC repro on #565: a key sliced over four deltas, the last one carrying more text.
    deltas = ["The key is sk-", "FAKE0TEST1", "FAKE0TEST1", "FAKE0TEST1 ok"]
    for events in (
        _openai_events([{"reasoning_content": d} for d in deltas]),
        _anthropic_events([("thinking_delta", deltas)]),
    ):
        assert _shown(events) == "The key is [redacted:openai] ok"


def test_openai_reasoning_secret_resolves_before_the_answer_starts() -> None:
    events = _openai_events(
        [{"reasoning_content": piece} for piece in _slice("note " + OPENAI_KEY, 4)] + [{"content": "answer"}]
    )
    kinds = [e["kind"] for e in events if e["kind"] in ("reason", "text")]
    assert kinds[-1] == "text" and kinds.index("text") == len(kinds) - 1
    assert "".join(e["text"] for e in events if e["kind"] == "reason") == "note [redacted:openai]"


def _anthropic_events(blocks: list[tuple[str, list[str]]]) -> list[dict]:
    lines = [{"type": "message_start", "message": {"usage": {"input_tokens": 3}}}]
    for index, (delta_type, pieces) in enumerate(blocks):
        field = "thinking" if delta_type == "thinking_delta" else "text"
        lines.append({"type": "content_block_start", "index": index, "content_block": {"type": field}})
        lines += [{"type": "content_block_delta", "index": index, "delta": {"type": delta_type, field: p}} for p in pieces]
        lines.append({"type": "content_block_stop", "index": index})
    lines.append({"type": "message_delta", "usage": {"output_tokens": 4}})
    body = "".join(f"event: {d['type']}\ndata: {json.dumps(d)}\n\n" for d in lines)

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    adapter = AnthropicGatewayAdapter(transport=httpx.MockTransport(handler))
    config = AdapterConfig(adapter="anthropic_gateway", model="claude-test", endpoint="http://fake", api_key="ak-test")

    async def go() -> list[dict]:
        return [e async for e in adapter.stream_events("hi", config)]

    return asyncio.run(go())


@pytest.mark.parametrize("secret", SECRETS)
@pytest.mark.parametrize("delta_type", ["thinking_delta", "text_delta"])
@pytest.mark.parametrize("parts", [1, 3, 6])
def test_anthropic_stream_masks_whole_and_sliced_secrets(secret: str, delta_type: str, parts: int) -> None:
    text = "the key is " + secret + " done"
    events = _anthropic_events([(delta_type, _slice(text, parts))])
    _assert_masked(events)
    assert _shown(events) == redact(text)[0]
    expected = "reason" if delta_type == "thinking_delta" else "text"
    assert {e["kind"] for e in events if "[redacted:" in e.get("text", "")} == {expected}


def test_anthropic_blocks_are_redacted_independently_and_flushed_at_block_end() -> None:
    events = _anthropic_events([
        ("thinking_delta", _slice("hold " + OPENAI_KEY, 3)),
        ("text_delta", _slice("then " + ROUTER_KEY, 3)),
    ])
    assert [e["text"] for e in events if e["kind"] == "reason"][-1] == "[redacted:openai]"
    assert "".join(e["text"] for e in events if e["kind"] == "reason") == "hold [redacted:openai]"
    assert "".join(e["text"] for e in events if e["kind"] == "text") == "then [redacted:openrouter]"
    assert any(e["kind"] == "usage" for e in events)


def test_anthropic_stream_that_ends_mid_block_still_flushes_redacted() -> None:
    body = "".join(
        f"data: {json.dumps({'type': 'content_block_delta', 'index': 0, 'delta': {'type': 'thinking_delta', 'thinking': p}})}\n\n"
        for p in _slice("see " + OPENAI_KEY, 3)
    )
    adapter = AnthropicGatewayAdapter(transport=httpx.MockTransport(lambda r: httpx.Response(200, text=body)))
    config = AdapterConfig(adapter="anthropic_gateway", model="m", endpoint="http://fake", api_key="ak")

    async def go() -> list[dict]:
        return [e async for e in adapter.stream_events("hi", config)]

    events = asyncio.run(go())
    assert _shown(events) == "see [redacted:openai]"


class _PassThrough:
    """Stands in for the redactor with the redaction taken out."""

    def feed(self, chunk: str) -> str:
        return chunk

    def flush(self) -> str:
        return ""


def test_removing_the_redaction_makes_the_sliced_fixtures_fail(monkeypatch: pytest.MonkeyPatch) -> None:
    sliced = _slice("the key is " + OPENAI_KEY, 4)
    for module in ("adapters.openai_compatible", "adapters.anthropic_gateway"):
        monkeypatch.setattr(f"{module}.StreamRedactor", _PassThrough)
    with pytest.raises(AssertionError):
        _assert_masked(_openai_events([{"reasoning_content": p} for p in sliced]))
    with pytest.raises(AssertionError):
        _assert_masked(_anthropic_events([("thinking_delta", sliced)]))
    with pytest.raises(AssertionError):
        _assert_masked(_anthropic_events([("text_delta", sliced)]))