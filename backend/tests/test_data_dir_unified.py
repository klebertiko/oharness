"""Issue #454: factory intake, sidecar token, workspaces and cli-runs all sit under resolve_data_dir."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

import data_dir
from adapters import cli_shared
from factory_intake import cli as factory_cli
from factory_intake import server as factory_server
from security import sidecar_token
from workspaces.config import Settings


def _unix_mode(path: Path) -> int:
    return path.stat().st_mode & 0o777


def test_factory_intake_db_uses_resolve_data_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OH_DATA_DIR", str(tmp_path))
    assert data_dir.factory_intake_db_path() == tmp_path / "factory_intake.db"
    assert factory_cli._intake_db_path() == tmp_path / "factory_intake.db"
    assert factory_server._intake_db_path() == tmp_path / "factory_intake.db"


def test_sidecar_token_path_uses_resolve_data_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OH_DATA_DIR", str(tmp_path))
    assert sidecar_token._token_path() == tmp_path / "sidecar.token"
    assert sidecar_token._token_dir() == tmp_path


def test_workspaces_home_uses_resolve_data_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OH_DATA_DIR", str(tmp_path))
    monkeypatch.delenv("OH_WORKSPACES_HOME", raising=False)
    assert Settings.from_env().home == tmp_path / "workspaces"


def test_cli_runs_uses_resolve_data_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OH_DATA_DIR", str(tmp_path))
    assert cli_shared.default_cli_cwd() == tmp_path / "cli-runs"
    assert (tmp_path / "cli-runs").is_dir()


def test_workspaces_override_still_wins(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OH_DATA_DIR", str(tmp_path / "data"))
    override = tmp_path / "custom-ws"
    monkeypatch.setenv("OH_WORKSPACES_HOME", str(override))
    assert Settings.from_env().home == override


def test_factory_db_migrates_when_only_legacy_exists(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    data = tmp_path / "data"
    home = tmp_path / "home"
    legacy = home / ".oharness"
    legacy.mkdir(parents=True)
    (legacy / "factory_intake.db").write_bytes(b"legacy-db")
    monkeypatch.setenv("OH_DATA_DIR", str(data))
    path = data_dir.factory_intake_db_path(env={"OH_DATA_DIR": str(data)}, home=home)
    assert path == data / "factory_intake.db"
    assert path.read_bytes() == b"legacy-db"
    assert (legacy / "factory_intake.db").read_bytes() == b"legacy-db"  # old kept


def test_factory_db_does_not_overwrite_existing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    data = tmp_path / "data"
    data.mkdir()
    (data / "factory_intake.db").write_bytes(b"new-db")
    home = tmp_path / "home"
    legacy = home / ".oharness"
    legacy.mkdir(parents=True)
    (legacy / "factory_intake.db").write_bytes(b"legacy-db")
    path = data_dir.factory_intake_db_path(env={"OH_DATA_DIR": str(data)}, home=home)
    assert path.read_bytes() == b"new-db"


def test_factory_db_migration_is_idempotent(tmp_path: Path) -> None:
    data = tmp_path / "data"
    home = tmp_path / "home"
    legacy = home / ".oharness"
    legacy.mkdir(parents=True)
    (legacy / "factory_intake.db").write_bytes(b"legacy-db")
    env = {"OH_DATA_DIR": str(data)}
    first = data_dir.factory_intake_db_path(env=env, home=home)
    second = data_dir.factory_intake_db_path(env=env, home=home)
    assert first == second and first.read_bytes() == b"legacy-db"


def test_workspaces_migrates_when_only_legacy_exists(tmp_path: Path) -> None:
    data = tmp_path / "data"
    local = tmp_path / "local"
    legacy = local / "OpenHarness" / "workspaces"
    (legacy / "state.json").parent.mkdir(parents=True)
    (legacy / "state.json").write_text('{"ok":true}', encoding="utf-8")
    home = data_dir.workspaces_home(
        env={"OH_DATA_DIR": str(data), "LOCALAPPDATA": str(local)},
        system="Windows",
        home=tmp_path / "home",
    )
    assert home == data / "workspaces"
    assert (home / "state.json").read_text(encoding="utf-8") == '{"ok":true}'
    assert (legacy / "state.json").is_file()


def test_workspaces_does_not_overwrite_existing(tmp_path: Path) -> None:
    data = tmp_path / "data"
    (data / "workspaces").mkdir(parents=True)
    (data / "workspaces" / "state.json").write_text("new", encoding="utf-8")
    local = tmp_path / "local"
    legacy = local / "OpenHarness" / "workspaces"
    legacy.mkdir(parents=True)
    (legacy / "state.json").write_text("old", encoding="utf-8")
    home = data_dir.workspaces_home(
        env={"OH_DATA_DIR": str(data), "LOCALAPPDATA": str(local)},
        system="Windows",
        home=tmp_path / "home",
    )
    assert (home / "state.json").read_text(encoding="utf-8") == "new"


def test_cli_runs_migrates_when_only_legacy_exists(tmp_path: Path) -> None:
    data = tmp_path / "data"
    local = tmp_path / "local"
    legacy = local / "OHarness" / "cli-runs"
    legacy.mkdir(parents=True)
    (legacy / "note.txt").write_text("run", encoding="utf-8")
    dest = data_dir.cli_runs_dir(
        env={"OH_DATA_DIR": str(data), "LOCALAPPDATA": str(local)},
        system="Windows",
        home=tmp_path / "home",
    )
    assert dest == data / "cli-runs"
    assert (dest / "note.txt").read_text(encoding="utf-8") == "run"
    assert (legacy / "note.txt").is_file()


def test_cli_runs_does_not_overwrite_existing(tmp_path: Path) -> None:
    data = tmp_path / "data"
    (data / "cli-runs").mkdir(parents=True)
    (data / "cli-runs" / "note.txt").write_text("new", encoding="utf-8")
    local = tmp_path / "local"
    legacy = local / "OHarness" / "cli-runs"
    legacy.mkdir(parents=True)
    (legacy / "note.txt").write_text("old", encoding="utf-8")
    dest = data_dir.cli_runs_dir(
        env={"OH_DATA_DIR": str(data), "LOCALAPPDATA": str(local)},
        system="Windows",
        home=tmp_path / "home",
    )
    assert (dest / "note.txt").read_text(encoding="utf-8") == "new"


def test_sidecar_token_is_not_copied_from_legacy(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Safer: a new token is minted under the unified directory; the old file is left alone."""
    data = tmp_path / "data"
    local = tmp_path / "local"
    legacy = local / "OHarness"
    legacy.mkdir(parents=True)
    (legacy / "sidecar.token").write_text("old-token-value", encoding="utf-8")
    monkeypatch.setenv("OH_DATA_DIR", str(data))
    monkeypatch.setenv("LOCALAPPDATA", str(local))
    monkeypatch.delenv(sidecar_token.TOKEN_ENV_VAR, raising=False)
    token = sidecar_token.get_or_create_token()
    assert token != "old-token-value"
    assert (data / "sidecar.token").is_file()
    assert (legacy / "sidecar.token").read_text(encoding="utf-8") == "old-token-value"
    assert "old-token-value" not in (data / "sidecar.token").read_text(encoding="utf-8")


@pytest.mark.skipif(os.name == "nt", reason="POSIX mode bits are the assert here")
def test_migrated_factory_db_permissions_are_owner_only(tmp_path: Path) -> None:
    data = tmp_path / "data"
    home = tmp_path / "home"
    legacy = home / ".oharness"
    legacy.mkdir(parents=True)
    src = legacy / "factory_intake.db"
    src.write_bytes(b"secret-db")
    os.chmod(src, 0o600)
    path = data_dir.factory_intake_db_path(env={"OH_DATA_DIR": str(data)}, home=home)
    assert _unix_mode(path) == 0o600


def test_migration_log_omits_personal_path(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    data = tmp_path / "data"
    home = tmp_path / "home-of-someone"
    legacy = home / ".oharness"
    legacy.mkdir(parents=True)
    (legacy / "factory_intake.db").write_bytes(b"x")
    with caplog.at_level("INFO", logger="data_dir"):
        data_dir.factory_intake_db_path(env={"OH_DATA_DIR": str(data)}, home=home)
    joined = " ".join(r.getMessage() for r in caplog.records)
    assert "home-of-someone" not in joined
    assert str(home) not in joined
    assert "factory intake" in joined.lower() or "previous location" in joined.lower()
