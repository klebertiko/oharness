"""FlowAdapter: decorates every AgentAdapter from get_adapter (ADR 0066).

When Flow is on, the only allowed mutation of AdapterConfig is a suffix on
`system_prompt` (layer A preamble). Permission, tools, ceilings and sampling
are never read or written here. `probe` always passes through unchanged.
"""
from __future__ import annotations

from dataclasses import replace
from typing import AsyncIterator

from adapters.base import AdapterConfig, AdapterResult, AgentAdapter, ProbeResult

from flow.governor import FlowState, current_state
from flow.preamble import PREAMBLE_MARKER, choose_preamble


def preamble_suffix(state: FlowState) -> str:
    """Layer A text when Flow is on; empty when off."""
    if not state.enabled:
        return ""
    return choose_preamble().text


def apply_flow_to_config(config: AdapterConfig, state: FlowState) -> AdapterConfig:
    """Return a config with at most one system_prompt preamble suffix when Flow is on."""
    if not state.enabled:
        return config
    suffix = preamble_suffix(state)
    if not suffix:
        return config
    base = config.system_prompt or ""
    if PREAMBLE_MARKER in base:
        return config  # already applied (broker/subagent may append after us)
    joined = f"{base}\n\n{suffix}" if base else suffix
    return replace(config, system_prompt=joined)


class FlowAdapter(AgentAdapter):
    """Decorator: reads the governor on every call; never wraps `probe`."""

    def __init__(self, inner: AgentAdapter) -> None:
        self._inner = inner

    @property
    def inner(self) -> AgentAdapter:
        """The wrapped adapter (registry wiring and diagnostics check its concrete type)."""
        return self._inner

    @property
    def __class__(self):  # type: ignore[override]
        # isinstance() falls back to ``__class__`` after the real type, so a wrapped
        # adapter still reads as its concrete class (I13 contract: Claude/Codex/Cursor
        # stay CLI-backed) while isinstance(x, FlowAdapter) keeps holding too.
        return type(self._inner)

    def __getattr__(self, name: str):
        # Anything that is not one of the four calls above reads through to the
        # wrapped adapter unchanged (attributes, helpers), so wrapping is invisible.
        if name == "_inner":
            raise AttributeError(name)
        return getattr(self._inner, name)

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
