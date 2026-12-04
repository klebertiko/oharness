"""Ledger rows written under the retired Studio source id move to `studio_nilo` (#489)."""
from __future__ import annotations

from sqlalchemy import create_engine, text

import database


def _engine(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'ledger.db'}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE usage_records (id INTEGER PRIMARY KEY, source VARCHAR(32))"))
    return engine


def test_legacy_source_rows_are_renamed_and_others_untouched(tmp_path) -> None:
    (legacy,) = database.USAGE_SOURCE_RENAMES
    engine = _engine(tmp_path)
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO usage_records (source) VALUES (:a), (:b), (:c)"),
                     {"a": legacy, "b": "harness", "c": "studio_nilo"})
        database._migrate_usage_sources(conn)
        rows = sorted(r[0] for r in conn.execute(text("SELECT source FROM usage_records")))
    assert rows == ["harness", "studio_nilo", "studio_nilo"]


def test_migration_is_idempotent_and_tolerates_a_missing_table(tmp_path) -> None:
    engine = create_engine(f"sqlite:///{tmp_path / 'empty.db'}")
    with engine.begin() as conn:
        database._migrate_usage_sources(conn)  # no table: nothing to do
    engine = _engine(tmp_path)
    with engine.begin() as conn:
        database._migrate_usage_sources(conn)
        database._migrate_usage_sources(conn)
        assert conn.execute(text("SELECT COUNT(*) FROM usage_records")).scalar() == 0
