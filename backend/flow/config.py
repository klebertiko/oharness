"""The Flow switch's global default: one row, off until someone turns it on (ADR 0065 / 0066)."""
from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from flow.governor import FlowState, get_governor
from models import FlowConfig

_ROW_ID = "global"


def _row_state(row: FlowConfig | None) -> FlowState:
    if row is None:
        return FlowState()
    return FlowState(enabled=bool(row.enabled), epoch=int(row.epoch or 0))


async def get_state(db: AsyncSession) -> FlowState:
    row = await db.get(FlowConfig, _ROW_ID)
    state = _row_state(row)
    get_governor().replace(state)
    return state


async def get_enabled(db: AsyncSession) -> bool:
    return (await get_state(db)).enabled


async def set_enabled(db: AsyncSession, enabled: bool) -> FlowState:
    row = await db.get(FlowConfig, _ROW_ID)
    if row is None:
        row = FlowConfig(id=_ROW_ID, enabled=False, epoch=0)
        db.add(row)
        await db.flush()
    if bool(row.enabled) != bool(enabled):
        row.epoch = int(row.epoch or 0) + 1
    row.enabled = enabled
    await db.commit()
    state = FlowState(enabled=bool(enabled), epoch=int(row.epoch or 0))
    get_governor().replace(state)
    return state


def resolve_flow_switch(run_setting: bool | None, default: bool) -> bool:
    """A run's own setting wins; `None` means "use the global default"."""
    return default if run_setting is None else run_setting
