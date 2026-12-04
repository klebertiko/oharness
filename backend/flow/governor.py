"""FlowGovernor: the single in-process mirror of the app's Flow switch (ADR 0066).

`FlowState{enabled, epoch}` is read on every model call. Persistence lives in
`flow_config` (see `flow.config`); this module never opens a database. Any
failure reading state means Flow is off.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class FlowState:
    enabled: bool = False
    epoch: int = 0


class FlowGovernor:
    """Mutable mirror of the persisted Flow switch. Fail-closed via `safe_state`."""

    def __init__(self, initial: FlowState | None = None) -> None:
        self._state = initial or FlowState()

    def snapshot(self) -> FlowState:
        return self._state

    def replace(self, state: FlowState) -> FlowState:
        self._state = state
        return self._state

    def safe_state(self) -> FlowState:
        try:
            return self.snapshot()
        except Exception:  # noqa: BLE001 — any failure => Flow off
            return FlowState(enabled=False, epoch=0)


_GOVERNOR = FlowGovernor()


def get_governor() -> FlowGovernor:
    return _GOVERNOR


def current_state() -> FlowState:
    try:
        return get_governor().safe_state()
    except Exception:  # noqa: BLE001
        return FlowState(enabled=False, epoch=0)


def reset_governor_for_tests(state: FlowState | None = None) -> None:
    """Test-only: put the process mirror back to a known state."""
    get_governor().replace(state or FlowState())
