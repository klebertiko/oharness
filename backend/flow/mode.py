"""flow_mode SSE payload (ADR 0066): which calls ran under Flow, and with which layer."""
from __future__ import annotations

from flow.governor import FlowState, current_state
from flow.layers import selected_layer_names
from flow.preamble import PREAMBLE_VERSION, choose_preamble

# Kept for existing tests that compare payload layers to the A-only arm.
FLOW_LAYERS_A: tuple[str, ...] = ("A",)


def flow_mode_payload(state: FlowState | None = None) -> dict:
    """Shape streamed at run start and whenever the effective Flow state changes."""
    s = state if state is not None else current_state()
    if not s.enabled:
        return {
            "on": False,
            "epoch": int(s.epoch),
            "layers": [],
            "paraphrase": None,
            "version": PREAMBLE_VERSION,
        }
    layers = list(selected_layer_names())
    choice = choose_preamble() if "A" in layers else None
    return {
        "on": True,
        "epoch": int(s.epoch),
        "layers": layers,
        "paraphrase": int(choice.index) if choice is not None else None,
        "version": choice.version if choice is not None else PREAMBLE_VERSION,
    }


class FlowModeTracker:
    """Emit the initial flow_mode once, then again only when (enabled, epoch) changes."""

    def __init__(self) -> None:
        self._last: tuple[bool, int] | None = None

    def poll(self) -> dict | None:
        state = current_state()
        key = (bool(state.enabled), int(state.epoch))
        if self._last == key:
            return None
        self._last = key
        return flow_mode_payload(state)
