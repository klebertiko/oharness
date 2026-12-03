"""FlowAdapter: decorates every AgentAdapter from get_adapter (ADR 0066).

When Flow is on, the only allowed mutation of AdapterConfig is a suffix on
`system_prompt`. Permission, tools, ceilings and sampling are never read or
written here. `probe` always passes through unchanged.
"""
from __future__ import annotations

from dataclasses import replace
from typing import AsyncIterator

from adapters.base import AdapterConfig, AdapterResult, AgentAdapter, ProbeResult

from flow.governor import FlowState, current_state


def preamble_suffix(_state: FlowState) -> str:
    """Layer A text. Empty until S2 lands the paraphrases; the hook exists so
    S1 can already prove the only mutation site is this suffix."""
    return ""


def apply_flow_to_config(config: AdapterConfig, state: FlowState) -> AdapterConfig:
    """Return a config with at most a system_prompt suffix when Flow is on."""
    if not state.enabled:
        return config
    suffix = preamble_suffix(state)
    if not suffix:
        return config
    base = config.system_prompt or ""
    joined = f"{base}\n\n{suffix}" if base else suffix
    return replace(config, system_prompt=joined)


class FlowAdapter(AgentAdapter):
    """Decorator: reads the governor on every call; never wraps `probe`."""

    def __init__(self, inner: AgentAdapter) -> None:
        self._inner = inner

    def _prepare(self, config: AdapterConfig) -> AdapterConfig:
        return apply_flow_to_config(config, current_state())

    async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
        return await self._inner.invoke(prompt, self._prepare(config))

    async def stream(self, prompt: str, config: AdapterConfig) -> AsyncIterator[str]:
        async for chunk in self._inner.stream(prompt, self._prepare(config)):
            yield chunk

    async def stream_events(self, prompt: str, config: AdapterConfig) -> AsyncIterator[dict]:
        async for event in self._inner.stream_events(prompt, self._prepare(config)):
            yield event

    async def probe(self, config: AdapterConfig) -> ProbeResult:
        return await self._inner.probe(config)
