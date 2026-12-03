"""GET/PUT /flow/config and local A/B proxy routes (ADR 0065 / 0066). Inherits sidecar authentication."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, StrictBool
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from flow import config
from flow.ab_proxies import AbProxyError, get_store

router = APIRouter(prefix="/flow", tags=["flow"])


class FlowConfigBody(BaseModel):
    enabled: StrictBool


def _payload(state) -> dict:
    return {"enabled": state.enabled, "epoch": state.epoch}


@router.get("/config")
async def get_flow_config(db: AsyncSession = Depends(get_db)):
    return _payload(await config.get_state(db))


@router.put("/config")
async def put_flow_config(body: FlowConfigBody, db: AsyncSession = Depends(get_db)):
    return _payload(await config.set_enabled(db, body.enabled))


@router.get("/ab/session")
async def get_ab_session():
    session = get_store().active_session()
    if session is None:
        return {"active": False, "session_id": None}
    return session


@router.post("/ab/session")
async def start_ab_session():
    """Explicit opt-in: start a local A/B proxy session (off by default)."""
    return get_store().start_session()


@router.delete("/ab/session")
async def end_ab_session():
    get_store().end_session()
    return {"active": False, "session_id": None}


@router.post("/ab/events")
async def post_ab_event(body: dict[str, Any]):
    try:
        return get_store().append(body)
    except AbProxyError as exc:
        msg = str(exc)
        if "inactive" in msg:
            raise HTTPException(status_code=409, detail=msg) from exc
        raise HTTPException(status_code=422, detail=msg) from exc


@router.get("/ab/events")
async def get_ab_events(session_id: str | None = None):
    try:
        events = get_store().export_events(session_id=session_id)
    except AbProxyError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    active = get_store().active_session()
    return {
        "session_id": (active or {}).get("session_id") or session_id,
        "events": events,
    }


@router.delete("/ab/events")
async def wipe_ab_events():
    """Erase local proxy JSONL files and clear any active session."""
    get_store().wipe()
    return {"events": []}
