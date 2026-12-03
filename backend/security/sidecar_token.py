"""
Local-process auth for the FastAPI sidecar.

SEC-3 (harness Security Gate, 2026-09-11): the sidecar bound to 127.0.0.1 and
CORS excluding "null" close the *remote* vector (any website, any browser tab
— proven exploitable before that fix via `Origin: null`). What neither of
those closes is a *local* one: any other process running as this Windows
user can still call the sidecar's mutating routes with no credential at all,
because loopback binding restricts *where from*, never *who*.

This module is the local answer: a random token, generated once and
persisted to a file only this user account can read, required on every
mutating request via `Authorization: Bearer <token>`. A page in a browser —
even one somehow running as this user — cannot read that file; only a
process with real filesystem access can, which is the same bar the CLI
adapters already assume for cwd/env (see adapters/cli_shared.py).

**What this does not yet cover, by design, not oversight:** the packaged
desktop build does not yet spawn this sidecar as a Tauri-managed child
process — src-tauri/tauri.conf.json currently has no `externalBin` (removed
earlier this session: "no packaged sidecar binary exists yet"). The intended
production shape is for Tauri's Rust side to generate this token, pass it to
the sidecar as an environment variable at spawn time, and inject it into the
webview the same way `window.__OH_API__` already is (see
frontend/src/lib/apiBase.ts). Until that integration exists, this module
persists the token to a file instead — good enough to close the local vector
in dev, but the file-based handoff below (`frontend/src/app/api/
sidecar-token/route.ts`, a same-origin Next server route) is a dev-only
bridge, not the production design. Revisit when the sidecar is actually
packaged.
"""

from __future__ import annotations

import os
import platform
import secrets
import time
from pathlib import Path

from security import owner_acl

# Re-exported for compatibility; production callers should import from security.owner_acl.
_set_protected_dacl = owner_acl._set_protected_dacl
restrict_to_current_user = owner_acl.restrict_to_current_user
restrict_fd_to_current_user = owner_acl.restrict_fd_to_current_user

TOKEN_HEADER = "authorization"
TOKEN_ENV_VAR = "OH_SIDECAR_TOKEN"
_WINNER_READ_ATTEMPTS = 50
_WINNER_READ_DELAY_S = 0.02
_STALE_EMPTY_S = 30.0


def _token_dir() -> Path:
    from data_dir import resolve_data_dir

    # Sidecar token lives under the unified data directory. The old
    # `%LOCALAPPDATA%/OHarness/sidecar.token` is not migrated: a fresh token is
    # minted here (ADR 0073). resolve_data_dir creates the folder when needed.
    return resolve_data_dir()


def _token_path() -> Path:
    from data_dir import sidecar_token_path

    return sidecar_token_path()


def _write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    while view:
        written = os.write(fd, view)
        if written <= 0:
            raise OSError("could not write the token file")
        view = view[written:]


def _read_winner_token(path: Path) -> str | None:
    """The token another process created at ``path``, waiting a bounded time while it is still empty.

    A symlink at the name is never followed. ``None`` when nothing usable shows up: the caller then
    keeps its own token in memory instead of writing a different one on top of a live writer's file.
    """
    for _ in range(_WINNER_READ_ATTEMPTS):
        if path.is_symlink():
            return None
        try:
            text = path.read_text(encoding="utf-8").strip()
        except FileNotFoundError:
            return None
        except OSError:
            return None
        if text:
            return text
        time.sleep(_WINNER_READ_DELAY_S)
    return None


def _create_exclusive(path: Path) -> int:
    """Create ``path`` for writing; ``FileExistsError`` if the name is taken (a link included)."""
    if platform.system() == "Windows":
        from . import win_files

        # WRITE_DAC: the ACL is set on this very handle, before any byte is written.
        return win_files.open_file(
            path,
            access=win_files.GENERIC_WRITE | win_files.WRITE_DAC,
            disposition=win_files.CREATE_NEW,
            binary_flags=os.O_WRONLY | getattr(os, "O_BINARY", 0),
        )
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0) | getattr(os, "O_CLOEXEC", 0)
    return os.open(path, flags, 0o600)


def _persist_token(path: Path, token: str) -> str | None:
    """Create ``path`` exclusively and owner-only, restrict it, and only then write the token.

    Returns the token on disk (this one, or a concurrent winner's) or ``None`` when it could not
    be stored restricted, in which case nothing is left behind and the caller keeps its token in
    memory for this run. The restriction is applied to the open descriptor (``fchmod``, or the
    handle's DACL on Windows), never to a name that could be swapped.
    """
    try:
        fd = _create_exclusive(path)
    except FileExistsError:
        return _read_winner_token(path)
    except OSError:
        return None
    try:
        if not owner_acl.restrict_fd_to_current_user(fd):
            raise OSError("could not restrict the token file")
        _write_all(fd, token.encode("utf-8"))
    except OSError:
        os.close(fd)
        path.unlink(missing_ok=True)
        return None
    os.close(fd)
    return token


def get_or_create_token() -> str:
    """The sidecar's own auth secret for this run.

    ``OH_SIDECAR_TOKEN`` in the environment wins when set — that is the seam
    a real Tauri-spawns-sidecar integration would use (env var at spawn
    time, never touching disk). Otherwise, generate once and persist to a
    user-restricted file so the token survives a sidecar restart without
    invalidating whatever the frontend has already cached. If the file cannot
    be created restricted, nothing is written and the token lives in this
    process only.
    """
    env_token = os.environ.get(TOKEN_ENV_VAR, "").strip()
    if env_token:
        return env_token

    path = _token_path()
    if path.is_file():
        existing = _read_winner_token(path)  # an empty file may be a live writer's: wait, never delete it
        if existing:
            return existing
        try:
            stale = time.time() - path.stat().st_mtime > _STALE_EMPTY_S
        except OSError:
            stale = False
        if not stale:
            return secrets.token_urlsafe(32)  # this run only; the other writer's file is left alone
        path.unlink(missing_ok=True)  # empty and old: its writer died, nothing was ever stored in it

    token = secrets.token_urlsafe(32)
    return _persist_token(path, token) or token
