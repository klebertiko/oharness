"""Two credential classes (ADR 0055). The class decides who a decision is attributed to; the client never names its actor.

* agent/integration: the ordinary sidecar token (package B, the MCP). It cannot take human-only actions.
* human: a session secret the app shell writes as one line on the sidecar's stdin (`OH_HUMAN_STDIN=1`). It is not the
  sidecar token and not in the token file. Without it configured, no request is human and decisions are unavailable
  (fail closed); `OH_FACTORY_DEV_HUMAN=1` is the explicit, documented development bridge.
"""
from __future__ import annotations

import hmac
import os
import secrets
import sys
import threading

from fastapi import Request

HUMAN_HEADER = 'x-oharness-human'
HUMAN_ENV = 'OH_HUMAN_TOKEN'  # scrubbed if present; never accepted as the credential (Tauri delivers only via stdin)
DEV_ENV = 'OH_FACTORY_DEV_HUMAN'
STDIN_ENV = 'OH_HUMAN_STDIN'  # '1': the shell writes the credential as one line on stdin, so it is never in the environment block of the process
STDIN_TIMEOUT_S = 2.0
_held: str | None = None


def _readline_with_timeout(stream, timeout_s: float = STDIN_TIMEOUT_S) -> str:
    """One line, or empty on timeout / closed stream. Fail closed: a hung stdin must not block boot forever."""
    if stream is not None and stream is not sys.stdin:
        try:
            return stream.readline()
        except Exception:
            return ''
    holder: list[str] = []

    def _read() -> None:
        try:
            holder.append(sys.stdin.readline())
        except Exception:
            holder.append('')

    worker = threading.Thread(target=_read, daemon=True)
    worker.start()
    worker.join(timeout_s)
    if worker.is_alive():
        return ''
    return holder[0] if holder else ''


def load_human_credential(stream=None) -> None:
    """Takes the credential off stdin (when the shell says so) into memory of this process only.

    Any leftover ``OH_HUMAN_TOKEN`` in the environment is removed and ignored: the desktop shell already
    delivers only via stdin (`src-tauri/src/lib.rs`), so the env path is not a supported channel.
    """
    global _held
    os.environ.pop(HUMAN_ENV, '')  # scrub legacy env if a parent left it; never accept it as the credential
    if os.environ.pop(STDIN_ENV, '') == '1':
        line = _readline_with_timeout(stream).strip()
        _held = line or None  # empty, closed, or timed-out stdin leaves no credential: fail closed
    else:
        _held = None


def _expected() -> str:
    return _held or ''


def _digest_match(presented: str, expected: str) -> bool:
    """Constant-time compare that never raises on non-ASCII headers (bytes path; mismatch → False → agent)."""
    try:
        return hmac.compare_digest(
            presented.encode('utf-8', 'replace'),
            expected.encode('utf-8', 'replace'),
        )
    except (TypeError, ValueError):
        return False


def credential_class(request: Request) -> str:
    expected = _expected()
    presented = request.headers.get(HUMAN_HEADER, '')
    if expected and presented and _digest_match(presented, expected):
        return 'human'
    return 'agent'


def human_available() -> bool:
    return bool(_expected()) or os.environ.get(DEV_ENV) == '1'


SCORER_HEADER = 'x-oharness-scorer'
# The run loop's own credential for recording scores. Made in this process at import and kept in memory only: it is not in the
# environment, the token file or any child process, so an agent holding the sidecar token cannot present it.
_scorer = secrets.token_urlsafe(32)


def scorer_credential() -> str:
    """For the run loop inside this process. Never hand it to an agent or write it anywhere."""
    return _scorer


def is_scorer(request: Request) -> bool:
    presented = request.headers.get(SCORER_HEADER, '')
    return bool(presented) and _digest_match(presented, _scorer)


def actor_for(request: Request) -> tuple[str, str | None]:
    cls = credential_class(request)
    if cls == 'human':
        return ('human', 'local-user')
    if os.environ.get(DEV_ENV) == '1' and not _expected():
        return ('human', 'local-user-dev')
    return ('agent', None)
