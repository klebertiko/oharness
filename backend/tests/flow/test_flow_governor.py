"""FlowGovernor (ADR 0066 S1): shared FlowState, fail-closed to off."""
from __future__ import annotations

import pytest

from flow.governor import FlowGovernor, FlowState, current_state, get_governor, reset_governor_for_tests


@pytest.fixture(autouse=True)
def _clean_governor():
    reset_governor_for_tests()
    yield
    reset_governor_for_tests()


def test_default_state_is_off_at_epoch_zero() -> None:
    assert current_state() == FlowState(enabled=False, epoch=0)


def test_replace_updates_what_every_call_reads() -> None:
    get_governor().replace(FlowState(enabled=True, epoch=3))
    assert current_state() == FlowState(enabled=True, epoch=3)
    get_governor().replace(FlowState(enabled=False, epoch=4))
    assert current_state().enabled is False
    assert current_state().epoch == 4


def test_governor_failure_returns_flow_off(monkeypatch: pytest.MonkeyPatch) -> None:
    gov = FlowGovernor()
    gov.replace(FlowState(enabled=True, epoch=7))

    def boom(_self):
        raise RuntimeError("mirror broken")

    monkeypatch.setattr(FlowGovernor, "snapshot", boom)
    assert gov.safe_state() == FlowState(enabled=False, epoch=0)


def test_module_current_state_is_fail_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    get_governor().replace(FlowState(enabled=True, epoch=2))

    def boom():
        raise RuntimeError("cannot read")

    monkeypatch.setattr("flow.governor.get_governor", boom)
    try:
        assert current_state() == FlowState(enabled=False, epoch=0)
    finally:
        monkeypatch.undo()
