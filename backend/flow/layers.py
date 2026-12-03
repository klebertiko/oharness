"""Selectable Flow text layers for the A/B runner (ADR 0066).

`FLOW_LAYERS` is env or an in-process override. The UI never exposes layer B;
default is A. Values: off · A · A+B.
"""
from __future__ import annotations

import os

FLOW_LAYERS_OFF = "off"
FLOW_LAYERS_A = "A"
FLOW_LAYERS_AB = "A+B"

_VALID = {FLOW_LAYERS_OFF, FLOW_LAYERS_A, FLOW_LAYERS_AB}
_ENV_KEY = "FLOW_LAYERS"

# None → read env (default A). Tests and the A/B runner call set_flow_layers.
_override: str | None = None


def _normalize(raw: str | None) -> str:
    if raw is None:
        return FLOW_LAYERS_A
    value = str(raw).strip()
    aliases = {
        "off": FLOW_LAYERS_OFF,
        "none": FLOW_LAYERS_OFF,
        "a": FLOW_LAYERS_A,
        "A": FLOW_LAYERS_A,
        "a+b": FLOW_LAYERS_AB,
        "A+B": FLOW_LAYERS_AB,
        "ab": FLOW_LAYERS_AB,
        "AB": FLOW_LAYERS_AB,
    }
    return aliases.get(value, FLOW_LAYERS_A if value not in _VALID else value)


def get_flow_layers() -> str:
    if _override is not None:
        return _normalize(_override)
    return _normalize(os.environ.get(_ENV_KEY))


def set_flow_layers(value: str) -> str:
    """Select layers for the current process (A/B runner or tests)."""
    global _override
    _override = _normalize(value)
    return _override


def reset_layers_for_tests() -> None:
    global _override
    _override = None


def selected_layer_names(layers: str | None = None) -> tuple[str, ...]:
    """Layers the current selection would apply when Flow is on."""
    choice = _normalize(layers) if layers is not None else get_flow_layers()
    if choice == FLOW_LAYERS_OFF:
        return ()
    if choice == FLOW_LAYERS_AB:
        return ("A", "B")
    return ("A",)


def includes_layer_a(layers: str | None = None) -> bool:
    return "A" in selected_layer_names(layers)


def includes_layer_b(layers: str | None = None) -> bool:
    return "B" in selected_layer_names(layers)
