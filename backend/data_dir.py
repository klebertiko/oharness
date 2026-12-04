"""The one place that says where OHarness keeps its on-disk data.

The desktop shell hands its sidecar `OH_DATA_DIR`, which is Tauri's `app_local_data_dir`: `<local data>/<bundle identifier>`.
A process the shell did not start (`oharness run --mode live`, `oharness providers ...`) has no shell to ask, so it derives the
same directory from the same identifier. A second, different default is how the CLI once looked at a database the app never wrote.

Scope: the connections database (`harness.db`), the secrets store (`secrets/`), the Forja intake database (`factory_intake.db`),
the sidecar token file (`sidecar.token`), the workspaces folder (`workspaces/`), and the CLI working directory (`cli-runs/`).
Project-local Forja definition trees (`.oharness/forja` inside a registered project) stay where they are — that path is part of
the project, not the app data directory.

When a previous location still has data and the new path does not, this module copies once (never deletes the old copy). The
sidecar token is the exception: a new token is minted under the unified directory; the old file is left alone (ADR 0073).

Safety: every location must be absolute (a relative one would resolve against whatever the current directory happens to be);
a directory this module creates is private to the person (POSIX `0700` from the first instant, a Windows ACL right after
creation, while the directory is still empty); the *default* location is never followed through a symbolic link or junction;
and a failure says what is wrong without echoing the path (it would put a personal folder name into logs and tracebacks).
"""

from __future__ import annotations

import logging
import os
import platform
import shutil
from collections.abc import Mapping
from pathlib import Path

# Keep equal to `identifier` in src-tauri/tauri.conf.json (tests/test_data_dir.py checks it).
APP_IDENTIFIER = "dev.oharness.app"

_log = logging.getLogger(__name__)


class DataDirError(RuntimeError):
    """The data directory cannot be used. The message never contains the path."""


def _absolute(name: str, value: str) -> Path:
    path = Path(value)
    if not path.is_absolute():
        raise DataDirError(f"{name} must be an absolute path")
    return path


def _is_link(path: Path) -> bool:
    return path.is_symlink() or path.is_junction()


def _ensure(path: Path, *, explicit: bool) -> None:
    """Create `path` private to the person when it does not exist; leave an existing folder exactly as it is."""
    from security import owner_acl  # late: this module must stay importable before the backend package layout is on sys.path

    try:
        if _is_link(path) and not explicit:
            raise DataDirError("the default data directory is a link; refusing to follow it (set OH_DATA_DIR to choose another location)")
        if path.is_dir():
            return
        if path.exists():
            raise DataDirError("the data directory is not a folder")
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.mkdir(path, 0o700)  # born private on POSIX: there is no instant at which it is readable by others
        except FileExistsError:
            if path.is_dir() and not (_is_link(path) and not explicit):
                return  # another process made it between our check and our mkdir
            raise DataDirError("the data directory is not a folder") from None
    except DataDirError:
        raise
    except OSError:
        raise DataDirError("the data directory could not be created") from None
    if not owner_acl.restrict_to_current_user(path):
        # Windows: the folder is empty here and sits under the person's own profile, which is private by default.
        _log.warning("could not restrict the OHarness data directory to the current user; check its permissions")


def resolve_data_dir(
    env: Mapping[str, str] | None = None,
    *,
    system: str | None = None,
    home: Path | None = None,
    create: bool = True,
) -> Path:
    """`OH_DATA_DIR` when set; otherwise the directory the desktop app uses on this platform. Always absolute."""
    env = os.environ if env is None else env
    configured = (env.get("OH_DATA_DIR") or "").strip()
    if configured:
        path, explicit = _absolute("OH_DATA_DIR", configured), True
    else:
        explicit = False
        system = system or platform.system()
        home = home or Path.home()
        if system == "Windows":
            local = (env.get("LOCALAPPDATA") or "").strip()
            base = _absolute("LOCALAPPDATA", local) if local else home / "AppData" / "Local"
        elif system == "Darwin":
            base = home / "Library" / "Application Support"
        else:
            xdg = (env.get("XDG_DATA_HOME") or "").strip()
            base = _absolute("XDG_DATA_HOME", xdg) if xdg else home / ".local" / "share"
        path = base / APP_IDENTIFIER
    if create:
        _ensure(path, explicit=explicit)
    return path


def _local_profile_base(
    env: Mapping[str, str],
    *,
    system: str | None,
    home: Path,
) -> Path:
    """Where pre-unification Windows-style paths lived (`LOCALAPPDATA` or `HOME`)."""
    system = system or platform.system()
    local = (env.get("LOCALAPPDATA") or "").strip()
    if local:
        return _absolute("LOCALAPPDATA", local)
    home_env = (env.get("HOME") or "").strip()
    if home_env:
        return _absolute("HOME", home_env)
    if system == "Windows":
        return home / "AppData" / "Local"
    return home


def _copy_file_atomic(src: Path, dest: Path, *, restrict: bool) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f"{dest.name}.migrating-{os.getpid()}")
    try:
        shutil.copy2(src, tmp)
        if restrict:
            from security import owner_acl

            if not owner_acl.restrict_to_current_user(tmp):
                raise OSError("could not restrict the migrated file")
            if os.name != "nt":
                os.chmod(tmp, 0o600)
        os.replace(tmp, dest)
    except Exception:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            # Best-effort cleanup of the temp file before re-raising the original error.
            pass
        raise


def _copy_tree_atomic(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f".{dest.name}.migrating-{os.getpid()}")
    try:
        if tmp.exists():
            raise OSError("a previous migration scratch folder is in the way")
        shutil.copytree(src, tmp)
        os.replace(tmp, dest)
    except Exception:
        # Leave the scratch folder: recursive delete of user-adjacent data is out of scope for this module.
        raise


def _migrate_file(src: Path, dest: Path, *, label: str, restrict: bool = False) -> bool:
    if dest.exists() or not src.is_file() or _is_link(src):
        return False
    try:
        _copy_file_atomic(src, dest, restrict=restrict)
    except OSError:
        _log.warning("could not migrate %s from a previous location", label)
        return False
    _log.info("migrated %s from a previous location", label)
    return True


def _migrate_tree(src: Path, dest: Path, *, label: str) -> bool:
    if dest.exists() or not src.is_dir() or _is_link(src):
        return False
    try:
        _copy_tree_atomic(src, dest)
    except OSError:
        _log.warning("could not migrate %s from a previous location", label)
        return False
    _log.info("migrated %s from a previous location", label)
    return True


def factory_intake_db_path(
    env: Mapping[str, str] | None = None,
    *,
    system: str | None = None,
    home: Path | None = None,
    create: bool = True,
) -> Path:
    """`{data_dir}/factory_intake.db`, copying once from `~/.oharness/factory_intake.db` when only the old file exists."""
    env = os.environ if env is None else env
    home = home or Path.home()
    root = resolve_data_dir(env, system=system, home=home, create=create)
    dest = root / "factory_intake.db"
    if not dest.exists():
        _migrate_file(home / ".oharness" / "factory_intake.db", dest, label="factory intake database", restrict=True)
    return dest


def workspaces_home(
    env: Mapping[str, str] | None = None,
    *,
    system: str | None = None,
    home: Path | None = None,
    create: bool = True,
) -> Path:
    """`OH_WORKSPACES_HOME` when set; otherwise `{data_dir}/workspaces`, with a one-shot copy from `OpenHarness/workspaces`."""
    env = os.environ if env is None else env
    override = (env.get("OH_WORKSPACES_HOME") or "").strip()
    if override:
        return _absolute("OH_WORKSPACES_HOME", override)
    home = home or Path.home()
    root = resolve_data_dir(env, system=system, home=home, create=create)
    dest = root / "workspaces"
    if not dest.exists():
        legacy = _local_profile_base(env, system=system, home=home) / "OpenHarness" / "workspaces"
        _migrate_tree(legacy, dest, label="workspaces folder")
    return dest


def cli_runs_dir(
    env: Mapping[str, str] | None = None,
    *,
    system: str | None = None,
    home: Path | None = None,
    create: bool = True,
) -> Path:
    """`{data_dir}/cli-runs`, with a one-shot copy from `OHarness/cli-runs` when only the old folder exists."""
    env = os.environ if env is None else env
    home = home or Path.home()
    root = resolve_data_dir(env, system=system, home=home, create=create)
    dest = root / "cli-runs"
    if not dest.exists():
        legacy = _local_profile_base(env, system=system, home=home) / "OHarness" / "cli-runs"
        _migrate_tree(legacy, dest, label="cli-runs folder")
    dest.mkdir(parents=True, exist_ok=True)
    return dest


def sidecar_token_path(
    env: Mapping[str, str] | None = None,
    *,
    system: str | None = None,
    home: Path | None = None,
    create: bool = True,
) -> Path:
    """`{data_dir}/sidecar.token`. The previous `OHarness/sidecar.token` is never copied (a new token is minted)."""
    root = resolve_data_dir(env, system=system, home=home, create=create)
    return root / "sidecar.token"
