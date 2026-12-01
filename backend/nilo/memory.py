"""What Nilo remembers. Only the person writes, edits and forgets it.

Every write comes from the person's own screen; nothing is taken from a
model reply, a file, a tool result or an event. A limit that would be
exceeded refuses the write and says why.
"""
from __future__ import annotations

import asyncio
import re

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from nilo.name_lock import FIXED_NAME_ERROR, rename_refusal
from nilo.orm import NiloMemory
from nilo.voice import MemoryBlock
from run_store import redact_value

KINDS = ("profile", "rule", "fact")
MAX_ITEMS = 300
MAX_CHARS = 600
MAX_INJECTED = 6_000
FORGET_PHRASE = "esquecer tudo"

_BEARER = re.compile(r"[Bb]earer\s+[A-Za-z0-9._~+/=-]{16,}")
_URL_PASSWORD = re.compile(r"(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{0,30}://[^\s/:@]+:[^\s/@]{3,}@")
_WRITES = asyncio.Lock()


class MemoryError(Exception):
    def __init__(self, code: str, status: int) -> None:
        self.code = code
        self.status = status


def _clean(text: str) -> str:
    plain = "".join(char for char in " ".join(text.split()) if char.isprintable())
    for _ in range(2):
        plain = _URL_PASSWORD.sub("[redacted:credential]", _BEARER.sub("[redacted:credential]", redact_value(plain)))
    return plain


def _check(kind: str, text: str) -> str:
    if kind not in KINDS:
        raise MemoryError("nilo.memory.error.badKind", 422)
    if rename_refusal(text):
        raise MemoryError(FIXED_NAME_ERROR, 422)
    clean = _clean(text)
    if not clean.strip():
        raise MemoryError("nilo.memory.error.empty", 422)
    if len(clean) > MAX_CHARS:
        raise MemoryError("nilo.memory.error.tooLong", 422)
    if rename_refusal(clean):
        raise MemoryError(FIXED_NAME_ERROR, 422)
    return clean


async def _room(db: AsyncSession, adding: bool) -> None:
    count = await db.scalar(select(func.count()).select_from(NiloMemory))
    if adding and (count or 0) >= MAX_ITEMS:
        raise MemoryError("nilo.memory.error.tooMany", 409)


def _row(item: NiloMemory) -> dict:
    return {
        "id": item.id,
        "kind": item.kind,
        "text": item.text,
        "pinned": bool(item.pinned),
        "created_at": item.created_at.isoformat() + "Z",
        "updated_at": item.updated_at.isoformat() + "Z",
    }


async def create(db: AsyncSession, *, kind: str, text: str, pinned: bool = False) -> dict:
    clean = _check(kind, text)
    async with _WRITES:
        await _room(db, True)
        item = NiloMemory(kind=kind, text=clean, pinned=bool(pinned))
        db.add(item)
        await db.commit()
        await db.refresh(item)
        return _row(item)


async def list_items(db: AsyncSession) -> list[dict]:
    rows = await db.scalars(select(NiloMemory).order_by(NiloMemory.pinned.desc(), NiloMemory.updated_at.desc()))
    return [_row(item) for item in rows]


async def update(db: AsyncSession, item_id: str, *, text: str | None = None, pinned: bool | None = None) -> dict:
    item = await db.get(NiloMemory, item_id)
    if item is None:
        raise MemoryError("nilo.memory.error.notFound", 404)
    if text is not None:
        item.text = _check(item.kind, text)
    if pinned is not None:
        item.pinned = bool(pinned)
    await db.commit()
    await db.refresh(item)
    return _row(item)


async def remove(db: AsyncSession, item_id: str) -> None:
    item = await db.get(NiloMemory, item_id)
    if item is None:
        raise MemoryError("nilo.memory.error.notFound", 404)
    await db.delete(item)
    await db.commit()


async def forget_all(db: AsyncSession, confirm: str | None) -> int:
    if confirm != FORGET_PHRASE:
        raise MemoryError("nilo.memory.error.confirm", 422)
    count = await db.scalar(select(func.count()).select_from(NiloMemory)) or 0
    await db.execute(delete(NiloMemory))
    await db.commit()
    return int(count)


def _ordered(rows: list[NiloMemory]) -> list[NiloMemory]:
    return sorted(rows, key=lambda item: (0 if item.pinned else 1, 0 if item.kind == "rule" else 1, -item.updated_at.timestamp()))


async def block_for(db: AsyncSession) -> MemoryBlock:
    """Everything kept. Rules are instructions. Profile and facts are data."""
    rows = list(await db.scalars(select(NiloMemory)))
    rules: list[str] = []
    facts: list[str] = []
    used = 0
    for item in _ordered(rows):
        line = item.text.strip()
        if not line:
            continue
        if used + len(line) > MAX_INJECTED:
            break
        used += len(line)
        if item.kind == "rule":
            rules.append(line)
        else:
            facts.append(f"{item.kind}: {line}")
    return MemoryBlock(rules="\n".join(rules), facts="\n".join(facts))
