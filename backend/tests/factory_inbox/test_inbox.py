"""Inbox of human decisions: derived from the work items, so an entry leaves by itself when it stops being true (ADR 0058)."""
from __future__ import annotations

from datetime import datetime, timezone

import anyio
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

from database import SessionLocal
from factory import service
from factory.inbox_orm import InboxDismissal
from factory.orm import WorkItem, WorkItemArtifact, WorkItemEvent, WorkItemRun
from main import app

HUMAN = {'x-oharness-human': 'human-secret'}


async def _reset():
    async with SessionLocal() as db:
        for table in (InboxDismissal, WorkItemEvent, WorkItemRun, WorkItemArtifact, WorkItem):
            await db.execute(delete(table))
        await db.commit()


@pytest.fixture()
def client(monkeypatch):
    from factory import auth as _factory_auth; monkeypatch.setattr(_factory_auth, '_held', 'human-secret')
    with TestClient(app) as c:
        anyio.run(_reset)
        yield c
    anyio.run(_reset)


def make(client, ref='r1', factory='payments'):
    resp = client.post('/factory/work-items', json={'factory_id': factory, 'title': f'Item {ref}', 'source': {'kind': 'manual', 'ref': ref}})
    assert resp.status_code == 201, resp.text
    return resp.json()['id']


def drive(item_id, fn):
    async def go():
        async with SessionLocal() as db:
            item = await service.get(db, item_id)
            await fn(db, item)
            await db.commit()
    anyio.run(go)


def inbox(client, **params):
    return client.get('/factory/inbox', params=params).json()


def kinds(client, **params):
    return sorted(e['type'] for e in inbox(client, **params)['entries'])


async def ask(db, item, text='Which environment?'):
    await service.enter_stage(db, item, 'triage', ('foreman', 'foreman'))
    await service.request_checkpoint(db, item, ('foreman', 'foreman'), 'question', text)


async def spec_ready(db, item):
    await service.enter_stage(db, item, 'spec', ('foreman', 'foreman'))
    item.spec_text, item.spec_revision = 'Do X.', 1
    await service.request_checkpoint(db, item, ('foreman', 'foreman'), 'spec')


async def handoff(db, item):
    service._move(item, 'handoff', 'waiting_merge')
    await service.add_event(db, item, 'checkpoint_requested', ('foreman', 'foreman'), {'kind': 'handoff'})


def test_an_empty_inbox_has_a_zero_count(client):
    assert inbox(client) == {'entries': [], 'count': 0}


def test_each_kind_of_wait_is_one_entry_with_what_to_do(client):
    q, s, h = make(client, 'q'), make(client, 's'), make(client, 'h')
    drive(q, ask)
    drive(s, spec_ready)
    drive(h, handoff)
    body = inbox(client)
    by_item = {e['work_item_id']: e for e in body['entries']}
    assert body['count'] == 3
    assert by_item[q]['type'] == 'question' and by_item[q]['summary'] == 'Which environment?' and by_item[q]['actions'] == ['answer']
    assert by_item[s]['type'] == 'spec_review' and set(by_item[s]['actions']) == {'approve_spec', 'edit_spec'}
    assert by_item[h]['type'] == 'handoff_ready' and set(by_item[h]['actions']) == {'confirm_merged', 'request_changes'}
    assert all(e['title'].startswith('Item ') and e['since'] for e in body['entries'])


def test_an_entry_leaves_by_itself_when_it_stops_being_true(client):
    q = make(client)
    drive(q, ask)
    assert kinds(client) == ['question']
    client.post(f'/factory/work-items/{q}/actions', json={'action': 'answer', 'text': 'staging'}, headers=HUMAN)
    assert 'question' not in kinds(client)  # answered: no longer waiting
    client.post(f'/factory/work-items/{q}/actions', json={'action': 'cancel'}, headers=HUMAN)
    assert kinds(client) == []


def test_an_answer_given_elsewhere_is_shown_once_as_information(client):
    q = make(client)
    drive(q, ask)
    client.post(f'/factory/work-items/{q}/actions', json={'action': 'answer', 'text': 'staging'}, headers=HUMAN)
    assert kinds(client, include_info='true') == ['question_answered']
    drive(q, lambda db, item: service.enter_stage(db, item, 'spec', ('foreman', 'foreman')))  # the work moved on
    assert kinds(client, include_info='true') == []


def test_blocked_and_failed_show_only_when_nothing_else_waits(client):
    stuck, failed, asking = make(client, 'stuck'), make(client, 'failed'), make(client, 'asking')

    async def block(db, item):
        service._move(item, 'implement', 'awaiting_human')

    async def fail(db, item):
        service._move(item, 'verify', 'failed')
        await service.add_event(db, item, 'failed', ('foreman', 'foreman'), {'reason': 'x'})
    drive(stuck, block)
    drive(failed, fail)
    drive(asking, ask)
    entries = {e['work_item_id']: e['type'] for e in inbox(client)['entries']}
    assert entries == {stuck: 'blocked', failed: 'failed', asking: 'question'}  # the question item is a question, not also blocked


def test_manual_resolve_hides_the_entry_and_undo_brings_it_back(client):
    q = make(client)
    drive(q, ask)
    entry = inbox(client)['entries'][0]
    agent_try = client.post(f"/factory/inbox/{entry['id']}/resolve")  # a personal queue: the human credential
    resolved = client.post(f"/factory/inbox/{entry['id']}/resolve", headers=HUMAN)
    assert agent_try.status_code == 403 and resolved.status_code == 204
    assert kinds(client) == [] and inbox(client)['count'] == 0
    assert kinds(client, include_resolved='true') == ['question']
    undone = client.delete(f"/factory/inbox/{entry['id']}/resolve", headers=HUMAN)
    assert undone.status_code == 204
    assert kinds(client) == ['question']
    unknown = client.post('/factory/inbox/question:nope:1/resolve', headers=HUMAN)
    assert unknown.status_code == 404


def test_a_new_question_on_the_same_item_is_a_new_entry(client):
    q = make(client)
    drive(q, ask)
    first = inbox(client)['entries'][0]
    client.post(f"/factory/inbox/{first['id']}/resolve", headers=HUMAN)
    client.post(f'/factory/work-items/{q}/actions', json={'action': 'answer', 'text': 'staging'}, headers=HUMAN)

    async def again(db, item):
        await service.request_checkpoint(db, item, ('foreman', 'foreman'), 'question', 'And the region?')
    drive(q, again)
    entries = inbox(client)['entries']
    assert [e['summary'] for e in entries] == ['And the region?'] and entries[0]['id'] != first['id']


def test_the_inbox_filters_by_factory_and_orders_newest_first(client):
    a, b, c = make(client, 'a'), make(client, 'b'), make(client, 'c', factory='billing')
    for item in (a, b, c):
        drive(item, ask)
    ordered = [e['work_item_id'] for e in inbox(client, factory_id='payments')['entries']]
    assert ordered == [b, a] and inbox(client)['count'] == 3
    assert [e['work_item_id'] for e in inbox(client, factory_id='billing')['entries']] == [c]


def test_the_inbox_only_reads_it_never_decides(client):
    q = make(client)
    drive(q, ask)
    before = client.get(f'/factory/work-items/{q}').json()['status']
    inbox(client)
    assert client.get(f'/factory/work-items/{q}').json()['status'] == before == 'awaiting_human'


# ---- review round

def test_old_waiting_items_are_not_pushed_out_by_newer_quiet_ones(client):
    q = make(client, 'old')
    drive(q, ask)
    for n in range(210):
        make(client, f'quiet-{n}')  # newer, queued: nothing for a person to do
    assert inbox(client)['count'] == 1 and kinds(client) == ['question']


def test_a_spec_to_review_and_an_open_question_are_both_listed(client):
    item = make(client)

    async def both(db, it):
        await spec_ready(db, it)
        await service.request_checkpoint(db, it, ('foreman', 'foreman'), 'question', 'Which API version?')
        service._move(it, 'spec', 'awaiting_human')
    drive(item, both)
    assert kinds(client) == ['question', 'spec_review']


def test_a_new_spec_revision_is_a_new_entry_after_the_old_one_was_resolved(client):
    item = make(client)
    drive(item, spec_ready)
    first = inbox(client)['entries'][0]
    client.post(f"/factory/inbox/{first['id']}/resolve", headers=HUMAN)
    assert kinds(client) == []
    client.post(f'/factory/work-items/{item}/actions', json={'action': 'edit_spec', 'text': 'Do Y.', 'base_revision': 1}, headers=HUMAN)
    entries = inbox(client)['entries']
    assert [e['type'] for e in entries] == ['spec_review'] and entries[0]['id'] != first['id']


def test_a_note_does_not_bring_back_a_resolved_blocked_entry(client):
    item = make(client)
    drive(item, lambda db, it: service.enter_stage(db, it, 'implement', ('foreman', 'foreman')))
    drive(item, _block)
    entry = inbox(client)['entries'][0]
    client.post(f"/factory/inbox/{entry['id']}/resolve", headers=HUMAN)
    client.post(f'/factory/work-items/{item}/actions', json={'action': 'note', 'text': 'fyi'}, headers=HUMAN)
    assert kinds(client) == []


async def _block(db, item):
    service._move(item, 'implement', 'awaiting_human')


def test_summaries_are_short(client):
    item = make(client)
    drive(item, lambda db, it: ask(db, it, 'x' * 5000))
    assert len(inbox(client)['entries'][0]['summary']) <= 500


def test_the_answered_notice_is_not_shown_for_an_item_a_person_holds(client):
    q = make(client)
    drive(q, ask)
    client.post(f'/factory/work-items/{q}/actions', json={'action': 'answer', 'text': 'staging'}, headers=HUMAN)
    client.post(f'/factory/work-items/{q}/actions', json={'action': 'claim', 'holder': 'me'}, headers=HUMAN)
    assert kinds(client, include_info='true') == []


def _history(client, item_id):
    return client.get(f'/factory/work-items/{item_id}/events').json()['events']


def _just_now(stamp: str) -> bool:
    moment = datetime.fromisoformat(stamp.replace('Z', '+00:00'))
    return abs((datetime.now(timezone.utc) - moment).total_seconds()) < 120


def test_resolve_and_undo_record_who_and_when_without_closing_the_question(client):
    q = make(client)
    drive(q, ask)
    entry = inbox(client)['entries'][0]
    # Undoing a choice that was never made leaves no trail. The call stays outside the assert: CodeQL treats a request there as a side effect.
    untouched = client.delete(f"/factory/inbox/{entry['id']}/resolve", headers=HUMAN)
    assert untouched.status_code == 204
    assert [e for e in _history(client, q) if e['type'] == 'inbox_restored'] == []
    first = client.post(f"/factory/inbox/{entry['id']}/resolve", headers=HUMAN)
    again = client.post(f"/factory/inbox/{entry['id']}/resolve", headers=HUMAN)  # once is enough
    assert first.status_code == 204 and again.status_code == 204
    still_open = client.get(f'/factory/work-items/{q}')
    assert still_open.json()['status'] == 'awaiting_human'  # the question is still open
    hidden = [e for e in _history(client, q) if e['type'] == 'inbox_resolved']
    assert len(hidden) == 1
    assert hidden[0]['actor'] == {'kind': 'human', 'id': 'local-user'} and _just_now(hidden[0]['at'])
    assert hidden[0]['data'] == {'entry_id': entry['id'], 'entry_type': 'question'}
    history = _history(client, q)
    assert not any(e['type'] == 'checkpoint_resolved' for e in history)
    assert kinds(client) == []
    undone = client.delete(f"/factory/inbox/{entry['id']}/resolve", headers=HUMAN)
    assert undone.status_code == 204
    restored = [e for e in _history(client, q) if e['type'] == 'inbox_restored']
    assert len(restored) == 1 and restored[0]['actor'] == {'kind': 'human', 'id': 'local-user'} and _just_now(restored[0]['at'])
    assert restored[0]['data']['entry_id'] == entry['id']
    assert kinds(client) == ['question'] and inbox(client)['entries'][0]['id'] == entry['id']


def test_resolving_a_blocked_item_does_not_mint_a_new_entry(client):
    item = make(client)
    drive(item, lambda db, it: service.enter_stage(db, it, 'implement', ('foreman', 'foreman')))
    drive(item, _block)
    entry = inbox(client)['entries'][0]
    assert entry['type'] == 'blocked'
    client.post(f"/factory/inbox/{entry['id']}/resolve", headers=HUMAN)
    again = inbox(client, include_resolved='true')['entries']
    assert [e['id'] for e in again] == [entry['id']] and again[0]['resolved'] is True and kinds(client) == []
    assert [e for e in _history(client, item) if e['type'] == 'inbox_resolved'][0]['actor']['kind'] == 'human'


def test_resolving_a_failure_keeps_the_entry_id_when_there_is_no_failed_event(client):
    item = make(client)

    async def fail_without_reason(db, it):
        service._move(it, 'verify', 'failed')
        await service.add_event(db, it, 'note', ('foreman', 'foreman'), {'text': 'context'})
    drive(item, fail_without_reason)
    entry = inbox(client)['entries'][0]
    client.post(f"/factory/inbox/{entry['id']}/resolve", headers=HUMAN)
    again = inbox(client, include_resolved='true')['entries']
    assert again[0]['id'] == entry['id'] and again[0]['resolved'] is True and kinds(client) == []
    audit = [e for e in _history(client, item) if e['type'] == 'inbox_resolved']
    assert len(audit) == 1 and audit[0]['actor']['kind'] == 'human' and audit[0]['data']['entry_id'] == entry['id']
