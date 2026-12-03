"""S10 (#369): authenticated local routes for A/B human proxies."""
from __future__ import annotations

import os
from pathlib import Path

import httpx
import pytest
from starlette.testclient import TestClient

from flow.ab_proxies import reset_store_for_tests
from main import app

TOKEN = os.environ["OH_SIDECAR_TOKEN"]


@pytest.fixture()
def client(tmp_path: Path):
    reset_store_for_tests(tmp_path / "flow_ab")
    with TestClient(app) as c:
        yield c
    reset_store_for_tests(tmp_path / "flow_ab_done")


def _raw_client() -> TestClient:
    c = TestClient(app)
    c.request = httpx.Client.request.__get__(c, TestClient)
    return c


def test_ab_proxy_routes_need_the_sidecar_token() -> None:
    raw = _raw_client()
    assert raw.get("/flow/ab/session").status_code == 401
    assert raw.post("/flow/ab/session").status_code == 401
    assert raw.post("/flow/ab/events", json={}).status_code == 401
    assert raw.get("/flow/ab/events").status_code == 401
    wiped = raw.delete("/flow/ab/events")
    assert wiped.status_code == 401


def test_session_off_by_default_and_opt_in(client: TestClient) -> None:
    assert client.get("/flow/ab/session").json() == {"active": False, "session_id": None}
    started = client.post("/flow/ab/session").json()
    assert started["active"] is True
    assert started["session_id"]
    assert client.get("/flow/ab/session").json() == started


def test_events_refused_when_session_inactive(client: TestClient) -> None:
    resp = client.post(
        "/flow/ab/events",
        json={
            "kind": "context_switch",
            "at": 1,
            "from": "chats",
            "to": "studio",
            "run_id": "r1",
        },
    )
    assert resp.status_code == 409


def test_round_trip_export_and_wipe(client: TestClient) -> None:
    sid = client.post("/flow/ab/session").json()["session_id"]
    event = {
        "kind": "time_to_first_action",
        "at": 50,
        "wait_ms": 120,
        "run_id": "r2",
    }
    assert client.post("/flow/ab/events", json=event).status_code == 200
    listed = client.get("/flow/ab/events").json()
    assert listed["session_id"] == sid or listed["events"][0]["session_id"] == sid
    assert listed["events"][0]["kind"] == "time_to_first_action"
    assert "content" not in listed["events"][0]
    ended = client.delete("/flow/ab/session")
    assert ended.status_code == 200
    assert client.get("/flow/ab/session").json()["active"] is False
    wiped = client.delete("/flow/ab/events")
    assert wiped.status_code == 200
    assert client.get("/flow/ab/events").json()["events"] == []


def test_content_fields_are_rejected(client: TestClient) -> None:
    client.post("/flow/ab/session")
    resp = client.post(
        "/flow/ab/events",
        json={
            "kind": "context_switch",
            "at": 1,
            "from": "chats",
            "to": "studio",
            "message": "please do not store me",
        },
    )
    assert resp.status_code == 422
    assert client.get("/flow/ab/events").json()["events"] == []


def test_correct_token_accepted_on_ab_session(tmp_path: Path) -> None:
    reset_store_for_tests(tmp_path / "flow_ab_auth")
    raw = _raw_client()
    ok = raw.post(
        "/flow/ab/session",
        headers={"Authorization": f"Bearer {TOKEN}"},
    )
    assert ok.status_code == 200
    assert ok.json()["active"] is True
