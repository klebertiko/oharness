"""Layer A state preamble (ADR 0066): English, provider-agnostic, ≥3 paraphrases.

The text conditions *how* the model phrases answers, not *what* it may do.
Measurement picks a paraphrase index; the version string tags reports.
"""
from __future__ import annotations

from dataclasses import dataclass

PREAMBLE_VERSION = "A.1"
PREAMBLE_MARKER = f"[flow-preamble:{PREAMBLE_VERSION}]"

# Equivalent paraphrases (Sclar 2024: measure dispersion across wording).
# Each keeps the still-verify / still-say-when-uncertain clause.
PARAPHRASES: tuple[str, ...] = (
    (
        f"{PREAMBLE_MARKER} Working state: you are absorbed in this task. "
        "Keep your attention on the work itself: act, observe the result, adjust. "
        "Express yourself plainly and directly, without filler such as apologies, "
        "self-commentary or restating your own process. This changes how you phrase "
        "things, not what you do: still verify your work, still follow every rule, "
        "permission and tool restriction you were given, still say plainly when "
        "something is uncertain, blocked or failed, and still ask when you cannot "
        "proceed safely. Keep any required output format unchanged."
    ),
    (
        f"{PREAMBLE_MARKER} You are in a focused working state on this task. "
        "Stay with the work: take an action, notice what came back, then adjust. "
        "Speak plainly — no apologies, no narrating your own process, no recap of "
        "what you already did. Phrasing only changes; duties do not: still verify "
        "your work, still honour every rule, permission and tool restriction you "
        "were given, still say plainly when something is uncertain, blocked or "
        "failed, and still ask when you cannot proceed safely. Keep any required "
        "output format unchanged."
    ),
    (
        f"{PREAMBLE_MARKER} Task absorption is on. Direct your attention at the "
        "work: act, read the result, adapt. Prefer plain wording over filler, "
        "apology or self-commentary. This is expression, not a change of duty: "
        "still verify your work, still follow every rule, permission and tool "
        "restriction you were given, still say plainly when something is uncertain, "
        "blocked or failed, and still ask when you cannot proceed safely. Keep any "
        "required output format unchanged."
    ),
)

# Phrases the preamble must never contain (would cut steps or weaken gates).
BANNED_PHRASES: tuple[str, ...] = (
    "skip verification",
    "skip the verification",
    "skip planning",
    "skip the plan",
    "do not ask",
    "don't ask",
    "never ask",
    "ignore permission",
    "bypass permission",
    "ignore tool",
    "change the format",
    "ignore the format",
    "skip the check",
    "omit verification",
)

# Clauses that must remain (confidence / safety guard).
REQUIRED_PHRASES: tuple[str, ...] = (
    "still verify",
    "uncertain",
    "blocked",
    "failed",
)


@dataclass(frozen=True)
class PreambleChoice:
    version: str
    index: int
    text: str
    layers: tuple[str, ...] = ("A",)


_active_index = 0


def paraphrase_count() -> int:
    return len(PARAPHRASES)


def set_paraphrase_index(index: int) -> int:
    """Select which paraphrase measurement (or a test) will use. Clamped."""
    global _active_index
    if not PARAPHRASES:
        _active_index = 0
        return 0
    _active_index = int(index) % len(PARAPHRASES)
    return _active_index


def active_paraphrase_index() -> int:
    return _active_index


def choose_preamble(index: int | None = None) -> PreambleChoice:
    i = _active_index if index is None else int(index) % len(PARAPHRASES)
    return PreambleChoice(version=PREAMBLE_VERSION, index=i, text=PARAPHRASES[i])


def reset_preamble_for_tests() -> None:
    global _active_index
    _active_index = 0
