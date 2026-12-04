"""Invariants of the Flow package (ADR 0066): only system_prompt may change."""
from __future__ import annotations

import ast
import asyncio
from dataclasses import replace
from pathlib import Path

from adapters.base import AdapterConfig, AdapterResult, AgentAdapter, ProbeResult
from flow.adapter import FlowAdapter, apply_flow_to_config
from flow.governor import FlowState, get_governor, reset_governor_for_tests


def setup_function() -> None:
    reset_governor_for_tests()


def teardown_function() -> None:
    reset_governor_for_tests()


class _RecordingInner(AgentAdapter):
    def __init__(self) -> None:
        self.configs: list[AdapterConfig] = []

    async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
        self.configs.append(config)
        return AdapterResult(content="ok")

    async def stream(self, prompt: str, config: AdapterConfig):
        self.configs.append(config)
        yield "ok"

    async def stream_events(self, prompt: str, config: AdapterConfig):
        self.configs.append(config)
        yield {"kind": "text", "text": "ok"}

    async def probe(self, config: AdapterConfig):
        self.configs.append(config)
        return ProbeResult(ok=True, health="live", detail="ok")


def _base_config() -> AdapterConfig:
    return AdapterConfig(
        adapter="mock",
        model="m",
        endpoint="http://example.test/v1",
        api_key="k",
        system_prompt="base rules",
        temperature=0.4,
        max_tokens=123,
        extra={"permission_mode": "ask", "tokenLimit": 50},
    )


def test_flow_adapter_only_mutates_system_prompt_suffix_when_on() -> None:
    get_governor().replace(FlowState(enabled=True, epoch=1))
    inner = _RecordingInner()
    original = _base_config()
    asyncio.run(FlowAdapter(inner).invoke("hi", original))
    used = inner.configs[-1]
    assert used.adapter == original.adapter
    assert used.model == original.model
    assert used.endpoint == original.endpoint
    assert used.api_key == original.api_key
    assert used.temperature == original.temperature
    assert used.max_tokens == original.max_tokens
    assert used.extra == original.extra
    assert used.system_prompt.startswith(original.system_prompt)


def test_flow_adapter_leaves_config_untouched_when_off() -> None:
    get_governor().replace(FlowState(enabled=False, epoch=0))
    inner = _RecordingInner()
    original = _base_config()
    asyncio.run(FlowAdapter(inner).invoke("hi", original))
    assert inner.configs[-1] == original


def test_probe_never_receives_flow_mutation() -> None:
    get_governor().replace(FlowState(enabled=True, epoch=1))
    inner = _RecordingInner()
    original = _base_config()
    asyncio.run(FlowAdapter(inner).probe(original))
    assert inner.configs[-1] == original


def test_apply_flow_to_config_only_touches_system_prompt() -> None:
    original = _base_config()
    on = apply_flow_to_config(original, FlowState(enabled=True, epoch=9))
    off = apply_flow_to_config(original, FlowState(enabled=False, epoch=9))
    assert off == original
    assert on.temperature == original.temperature
    assert on.max_tokens == original.max_tokens
    assert on.extra == original.extra
    assert on.adapter == original.adapter
    assert on.system_prompt.startswith(original.system_prompt)
    bare = replace(original, system_prompt="")
    applied = apply_flow_to_config(bare, FlowState(enabled=True, epoch=1))
    assert applied.temperature == bare.temperature
    assert applied.max_tokens == bare.max_tokens
    assert applied.extra == bare.extra


def test_flow_package_does_not_import_permission_tool_ceiling_or_sampling() -> None:
    """flow/ must not import the modules that own permission, tools, ceilings or sampling knobs."""
    forbidden_roots = {
        "sandbox.broker",
        "sandbox.hooks",
        "sandbox.permission",
        "usage_tracking",
        "permission",
    }
    forbidden_names = {"temperature", "max_tokens", "tokenLimit", "permission_mode", "ToolsRequest", "ToolBroker"}
    root = Path(__file__).resolve().parents[2] / "flow"
    offenders: list[str] = []
    for path in sorted(root.glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                modules = []
                if isinstance(node, ast.Import):
                    modules = [a.name for a in node.names]
                elif node.module:
                    modules = [node.module]
                for mod in modules:
                    if any(mod == root_name or mod.startswith(root_name + ".") for root_name in forbidden_roots):
                        offenders.append(f"{path.name}:import:{mod}")
            if isinstance(node, ast.keyword) and node.arg in forbidden_names:
                offenders.append(f"{path.name}:kw:{node.arg}")
            if isinstance(node, ast.Attribute) and node.attr in forbidden_names:
                offenders.append(f"{path.name}:attr:{node.attr}")
    assert offenders == []
