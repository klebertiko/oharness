"""Flow: advisory evidence (#336) and the shared Flow state (ADR 0066)."""
from flow.governor import FlowState, current_state, get_governor
from flow.layers import get_flow_layers, set_flow_layers
from flow.mode import FLOW_LAYERS_A, FlowModeTracker, flow_mode_payload
from flow.preamble import (
    PREAMBLE_VERSION,
    active_paraphrase_index,
    choose_preamble,
    set_paraphrase_index,
)

__all__ = [
    "FLOW_LAYERS_A",
    "FlowModeTracker",
    "FlowState",
    "PREAMBLE_VERSION",
    "active_paraphrase_index",
    "choose_preamble",
    "current_state",
    "flow_mode_payload",
    "get_flow_layers",
    "get_governor",
    "set_flow_layers",
    "set_paraphrase_index",
]
