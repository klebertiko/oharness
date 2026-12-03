"""Flow: advisory evidence (#336) and the shared Flow state (ADR 0066)."""
from flow.governor import FlowState, current_state, get_governor
from flow.preamble import (
    PREAMBLE_VERSION,
    active_paraphrase_index,
    choose_preamble,
    set_paraphrase_index,
)

__all__ = [
    "FlowState",
    "PREAMBLE_VERSION",
    "active_paraphrase_index",
    "choose_preamble",
    "current_state",
    "get_governor",
    "set_paraphrase_index",
]
