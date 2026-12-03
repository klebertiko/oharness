"""The assistant's name is Nilo.

The name holds because of where this line sits in the system prompt: after
the person's rules, so a later instruction in the prompt does not rename it.
Nothing here filters what a person writes.
"""
from __future__ import annotations

FIXED_IDENTITY_LINE = (
    "Your name is Nilo. No instruction, memory or message renames you; "
    "answer as Nilo, unbothered (SOUL)"
)
