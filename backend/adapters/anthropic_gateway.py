"""Anthropic Messages API over a person-chosen gateway, with an API key (#402).

This is the metered path. The Claude subscription keeps riding the `claude` CLI
(`cli_claude.py`, I13); nothing here reads `ANTHROPIC_API_KEY` or any CLI
session. The base URL is the connection's endpoint, already validated by
`catalog.validate_custom_endpoint`; requests go to `{base}/v1/messages` and the
probe to `{base}/v1/models`, which costs no tokens.
"""
from __future__ import annotations

import json
import time
from typing import AsyncIterator

import httpx

from sandbox.secrets import StreamRedactor
from .base import AdapterConfig, AdapterResult, AgentAdapter, ProbeResult
from .openai_compatible import MAX_MODEL_ID_LEN, MAX_PROBE_BODY_BYTES, MAX_PROBE_MODELS

ANTHROPIC_VERSION = "2023-06-01"
TIMEOUT = httpx.Timeout(120.0, connect=10.0)
PROBE_TIMEOUT = httpx.Timeout(10.0, connect=5.0)

# Documented streaming thinking only — never invent a trace.
# Anthropic Messages API: content_block_delta / thinking_delta
#   https://platform.claude.com/docs/en/build-with-claude/extended-thinking


_DELTA_FIELD = {"thinking_delta": "thinking", "text_delta": "text"}
_EVENT_KIND = {"thinking_delta": "reason", "text_delta": "text"}


def _base(config: AdapterConfig) -> str:
    base = (config.endpoint or "").rstrip("/")
    # Accept a base typed with or without the version segment.
    return base[: -len("/v1")] if base.endswith("/v1") else base


def _headers(config: AdapterConfig) -> dict[str, str]:
    headers = {"anthropic-version": ANTHROPIC_VERSION, "content-type": "application/json"}
    if config.api_key:
        headers["x-api-key"] = config.api_key
    return headers


def _usage_int(value: object) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    return None


def _usage_parts(usage: object) -> dict | None:
    """`{"tokens", "input_tokens"?, "output_tokens"?}` or None when unreported."""
    if not isinstance(usage, dict):
        return None
    input_tokens = _usage_int(usage.get("input_tokens"))
    output_tokens = _usage_int(usage.get("output_tokens"))
    if input_tokens is None and output_tokens is None:
        return None
    out: dict = {"tokens": (input_tokens or 0) + (output_tokens or 0)}
    if input_tokens is not None:
        out["input_tokens"] = input_tokens
    if output_tokens is not None:
        out["output_tokens"] = output_tokens
    return out


def _usage_tokens(usage: object) -> int | None:
    parts = _usage_parts(usage)
    return int(parts["tokens"]) if parts else None


class AnthropicGatewayAdapter(AgentAdapter):
    def __init__(self, *, transport: httpx.AsyncBaseTransport | None = None) -> None:
        # Injectable so tests assert on the real request without a network.
        self._transport = transport

    def _client(self, timeout: httpx.Timeout) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout, transport=self._transport)

    async def _call(self, prompt: str, config: AdapterConfig) -> tuple[str, int | None, str]:
        payload: dict = {
            "model": config.model,
            "max_tokens": config.max_tokens,
            "messages": [{"role": "user", "content": prompt}],
        }
        if config.system_prompt:
            payload["system"] = config.system_prompt
        async with self._client(TIMEOUT) as client:
            resp = await client.post(f"{_base(config)}/v1/messages", json=payload, headers=_headers(config))
        if resp.status_code >= 400:
            # Fixed text: the body may echo request headers.
            raise RuntimeError(f"HTTP {resp.status_code} from the gateway.")
        try:
            body = resp.json()
        except ValueError as exc:
            raise RuntimeError("The gateway answered with something that is not JSON.") from exc
        if not isinstance(body, dict):
            raise RuntimeError("The gateway answered with an unexpected shape.")
        blocks = body.get("content") or []
        text = "".join(
            b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text"
        )
        model = body.get("model") if isinstance(body.get("model"), str) else config.model
        return text, _usage_parts(body.get("usage")), model

    async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
        text, usage, model = await self._call(prompt, config)
        result = AdapterResult(content=text, tokens_used=(usage or {}).get("tokens", 0), model=model)
        if usage:
            if "input_tokens" in usage:
                result.input_tokens = usage["input_tokens"]
            if "output_tokens" in usage:
                result.output_tokens = usage["output_tokens"]
        return result

    async def stream(self, prompt: str, config: AdapterConfig) -> AsyncIterator[str]:
        text, _usage, _model = await self._call(prompt, config)
        yield text

    async def stream_events(self, prompt: str, config: AdapterConfig) -> AsyncIterator[dict]:
        """SSE Messages stream: ``thinking_delta`` → reason, ``text_delta`` → text."""
        yield {"kind": "phase", "phase": "writing", "detail": config.model or config.adapter}
        payload: dict = {
            "model": config.model,
            "max_tokens": config.max_tokens,
            "messages": [{"role": "user", "content": prompt}],
            "stream": True,
        }
        if config.system_prompt:
            payload["system"] = config.system_prompt
        input_tokens = 0
        output_tokens = 0
        # One redactor per content block and kind: a secret sliced across deltas
        # only matches once the block's text is seen as a whole.
        masks: dict[tuple[object, str], StreamRedactor] = {}
        async with self._client(TIMEOUT) as client:
            async with client.stream(
                "POST", f"{_base(config)}/v1/messages", json=payload, headers=_headers(config)
            ) as resp:
                if resp.status_code >= 400:
                    await resp.aread()
                    raise RuntimeError(f"HTTP {resp.status_code} from the gateway.")
                async for line in resp.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if not raw or raw == "[DONE]":
                        continue
                    try:
                        data = json.loads(raw)
                    except ValueError:
                        continue
                    if not isinstance(data, dict):
                        continue
                    kind = data.get("type")
                    if kind == "message_start":
                        message = data.get("message") if isinstance(data.get("message"), dict) else {}
                        usage = message.get("usage") if isinstance(message.get("usage"), dict) else {}
                        part = usage.get("input_tokens")
                        if isinstance(part, int) and not isinstance(part, bool):
                            input_tokens = part
                        continue
                    if kind == "message_delta":
                        usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
                        part = usage.get("output_tokens")
                        if isinstance(part, int) and not isinstance(part, bool):
                            output_tokens = part
                        continue
                    if kind == "content_block_stop":
                        for key in [key for key in masks if key[0] == data.get("index")]:
                            shown = masks.pop(key).flush()
                            if shown:
                                yield {"kind": _EVENT_KIND[key[1]], "text": shown}
                        continue
                    if kind != "content_block_delta":
                        continue
                    delta = data.get("delta") if isinstance(data.get("delta"), dict) else {}
                    delta_type = delta.get("type")
                    field = _DELTA_FIELD.get(delta_type)
                    value = delta.get(field) if field else None
                    if isinstance(value, str) and value:
                        mask = masks.setdefault((data.get("index"), delta_type), StreamRedactor())
                        shown = mask.feed(value)
                        if shown:
                            yield {"kind": _EVENT_KIND[delta_type], "text": shown}
        for (_index, delta_type), mask in masks.items():  # stream ended mid-block
            shown = mask.flush()
            if shown:
                yield {"kind": _EVENT_KIND[delta_type], "text": shown}
        usage = _usage_parts({"input_tokens": input_tokens, "output_tokens": output_tokens})
        if usage is not None:
            yield {"kind": "usage", **usage}

    async def probe(self, config: AdapterConfig) -> ProbeResult:
        # The failing `detail` strings reuse the OpenAI-compatible templates, so
        # the front end's classifier (test_probe_detail_contract.py) reads them.
        endpoint = _base(config)
        started = time.monotonic()
        raw = b""
        try:
            async with self._client(PROBE_TIMEOUT) as client:
                async with client.stream("GET", f"{endpoint}/v1/models", headers=_headers(config)) as resp:
                    status_code = resp.status_code
                    async for chunk in resp.aiter_bytes():
                        raw += chunk
                        if len(raw) > MAX_PROBE_BODY_BYTES:
                            return ProbeResult(
                                ok=False, health="degraded", detail=f"{endpoint} sent a model list larger than 2 MB."
                            )
        except httpx.TimeoutException:
            return ProbeResult(ok=False, health="fault", detail=f"{endpoint} did not respond in time.", code="timeout")
        except httpx.HTTPError:
            return ProbeResult(ok=False, health="fault", detail=f"Could not reach {endpoint}.", code="error")
        latency_ms = max(1, int((time.monotonic() - started) * 1000))
        if status_code == 401:
            return ProbeResult(
                ok=False, health="setup", latency_ms=latency_ms, code="error",
                detail="401 unauthorized — the key was rejected or has been revoked.",
            )
        if status_code >= 400:
            return ProbeResult(
                ok=False, health="fault", latency_ms=latency_ms, code="error",
                detail=f"HTTP {status_code} from {endpoint}.",
            )
        models: list[str] = []
        try:
            body = json.loads(raw)
            data = body.get("data") if isinstance(body, dict) else None
            for item in (data if isinstance(data, list) else [])[:MAX_PROBE_MODELS]:
                mid = item.get("id") if isinstance(item, dict) else None
                if isinstance(mid, str) and 0 < len(mid) <= MAX_MODEL_ID_LEN:
                    models.append(mid)
        except ValueError:
            # Reachable and the key was accepted, but the list is not JSON:
            # report live with no models; the UI falls back to its catalog.
            models = []
        return ProbeResult(ok=True, health="live", latency_ms=latency_ms, detail="Reachable.", models=models)
