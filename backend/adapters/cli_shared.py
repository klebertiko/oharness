"""
Shared subprocess-spawn primitives for CLI-backed adapters (Claude Code, Cursor).

Every CLI adapter rides the vendor's own authenticated session (Claude Pro/Max,
Cursor Pro) instead of a metered API key. The security posture below is what
makes spawning a real subprocess from user-supplied chat text an acceptable
default rather than an open injection surface:

  * argv only, never a shell string — every spawn goes through
    ``asyncio.create_subprocess_exec`` with a literal argv list. Prompt text is
    one argv element; there is no shell to reinterpret quotes, ``&&``, ``|``,
    backticks, or newlines embedded in it.
  * cwd is always one of: a caller-supplied directory that actually exists on
    disk, or a fixed, app-owned default (`default_cli_cwd`). Never the
    sidecar process's own ambient working directory, which callers do not
    control and which could be anywhere.
  * env is rebuilt from an explicit allowlist (`scrub_env`), never passed
    through wholesale — only what a CLI needs to find its own config/session
    (PATH, USERPROFILE/HOME, APPDATA, …). No vendor API keys, no unrelated
    secrets from the sidecar's own environment.
  * every spawn is timeboxed. On timeout or task cancellation the child is
    killed and reaped before the coroutine returns — nothing is left running
    unattended.
"""
from __future__ import annotations

import asyncio
import math
import os
import platform
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import AsyncIterator, Callable

from .base import AdapterResult

# What a CLI needs to locate its own config/session and run at all.
# Deliberately excludes ANTHROPIC_API_KEY, OPENAI_API_KEY, CURSOR_API_KEY, or
# any other vendor credential — the entire point of this path is to ride the
# CLI's own logged-in session, never a metered key pulled from the environment.
_ENV_ALLOWLIST = (
    "PATH",
    "PATHEXT",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "WINDIR",
    "TEMP",
    "TMP",
    "COMSPEC",
    "USERNAME",
    "USER",
    "LANG",
    "LC_ALL",
)
# Windows env-var names are conventionally mixed-case (`SystemRoot`) but the
# OS treats lookups case-insensitively, and `os.environ` on Windows preserves
# whatever casing the process actually has (observed on this machine:
# `SYSTEMROOT`, all caps). Matching case-sensitively against a fixed-case
# allowlist silently drops variables a CLI genuinely needs — confirmed live:
# without SystemRoot, Claude Code's bundled runtime (Bun) refuses to make
# network requests at all. Compare uppercased on both sides instead.
_ENV_ALLOWLIST_UPPER = {k.upper() for k in _ENV_ALLOWLIST}

DEFAULT_TIMEOUT_S = 120.0
# Cap on how much of each of stdout/stderr `run_cli` keeps in memory (#455).
MAX_STREAM_BYTES = 1 * 1024 * 1024
# Cap on one JSONL / text line while streaming CLI stdout (#302 / #561).
MAX_LINE_BYTES = 64 * 1024


def is_windows() -> bool:
    return platform.system() == "Windows"


def scrub_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    """Rebuild a minimal environment from the allowlist. Never pass the
    sidecar's full environment through — it may carry other providers' API
    keys or unrelated secrets that a spawned CLI has no business seeing."""
    env = {k: v for k, v in os.environ.items() if k.upper() in _ENV_ALLOWLIST_UPPER}
    if extra:
        env.update(extra)
    return env


def default_cli_cwd() -> Path:
    """Fixed, app-owned working directory used when the caller has not pinned
    one to a specific harness/project directory. Never the sidecar process's
    own cwd, which callers do not control."""
    from data_dir import cli_runs_dir

    return cli_runs_dir()

# What cmd.exe (and wt.exe, for `;`) would read as syntax instead of a file name.
PROGRAM_PATH_SYNTAX = frozenset('&|^%!"<>;')


def checked_program(path: str, names: frozenset[str], *, windows: bool) -> str:
    """A program path found by a PATH lookup, or a refusal. It is never rewritten.

    Absolute, with a basename from the caller's fixed table, and none of the
    characters a command interpreter or a terminal would parse. A caller passes
    it as ``executable=`` (or as one argument after a literal program), so no
    PATH or current-directory search decides what runs.
    """
    pure = PureWindowsPath(path) if windows else PurePosixPath(path)
    if not pure.is_absolute() or pure.name.lower() not in names:
        raise ValueError("refused")
    if any(ch in PROGRAM_PATH_SYNTAX or ord(ch) < 32 for ch in path):
        raise ValueError("refused")
    return path


def inert_cwd(*, windows: bool | None = None) -> str:
    """A working directory the user's own processes cannot write to.

    Agent runs write under ``default_cli_cwd()``, so a program started there
    can be shadowed by a file a run planted: cmd.exe looks a name up in its
    current directory first, and a CLI reads project config from it. Windows
    gets ``%SystemRoot%/System32`` (admin-only writes, and the real cmd.exe
    lives there), everything else gets ``/``. Nothing is created or cleaned,
    so there is no window between a check and its use.
    """
    if windows is None:
        windows = is_windows()
    if windows:
        root = os.environ.get("SYSTEMROOT") or os.environ.get("SystemRoot") or r"C:\Windows"
        return str(PureWindowsPath(root, "System32"))
    return "/"


def resolve_cwd(requested: str | None, *, root: Path | str | None = None) -> Path:
    """A caller may pin cwd via ``AdapterConfig.extra["cwd"]`` — a Cowork
    project's root directory, now that that concept exists upstream
    (``routers/execution.py`` resolves and validates it against the
    ``cowork_projects`` table before it ever reaches here, passing the same
    validated path again as ``extra["cwd_root"]``). It must resolve to a
    real, existing directory *inside* ``root`` — the app-owned CLI-runs tree
    by default, or the caller's validated project root when one was passed —
    anything else, including a path that escapes it via ``..`` or an
    absolute path elsewhere on disk, falls back to the safe default rather
    than silently inheriting an unvalidated path. This is the only place
    that trust decision is made; a caller that skips validation and passes
    an arbitrary ``root`` reopens exactly the gap this check exists to
    close, so only a DB-validated path may ever reach ``root``."""
    if requested:
        base = Path(root) if root else default_cli_cwd()
        try:
            p = Path(requested).resolve()
            if p.is_dir() and p.is_relative_to(base.resolve()):
                return p
        except OSError:
            pass
    return default_cli_cwd()


def find_cli(name: str) -> str | None:
    """PATH lookup for a directly-executable binary that never considers cwd.

    Only absolute entries on ``PATH`` are searched (empty, ``.``, and relative
    directories are skipped). The match is resolved to an absolute path and
    must be a regular file. On Windows, ``PATHEXT`` extensions are tried the
    same way ``CreateProcess`` would — without the cwd-first search that
    ``shutil.which`` performs (#456).
    """
    if not name or os.sep in name or (os.altsep and os.altsep in name):
        return None
    windows = is_windows()
    if windows:
        pathext = [e for e in os.environ.get("PATHEXT", ".COM;.EXE;.BAT;.CMD").split(";") if e]
        lower = name.lower()
        if any(lower.endswith(ext.lower()) for ext in pathext):
            candidates = (name,)
        else:
            candidates = tuple(name + ext for ext in pathext)
    else:
        candidates = (name,)
    for raw in os.environ.get("PATH", "").split(os.pathsep):
        if not raw or raw == ".":
            continue
        directory = Path(raw)
        if not directory.is_absolute():
            continue
        for candidate in candidates:
            path = directory / candidate
            try:
                if not path.is_file():
                    continue
                if not windows and not os.access(path, os.X_OK):
                    continue
                # Absolute already (directory is absolute). No resolve(): app
                # execution aliases on Windows are reparse points that a strict
                # resolve rejects, and shutil.which never resolved either.
                return str(path)
            except OSError:
                continue
    return None


def find_cli_script(name: str, ext: str) -> str | None:
    """Manually scan PATH for ``<name><ext>``.

    ``shutil.which`` only resolves extensions listed in ``PATHEXT`` on
    Windows, which does not include ``.ps1`` — even though a ``.ps1`` is the
    real entry point some CLIs install alongside a ``.cmd`` shim (cursor-agent
    ships both). A ``.cmd``/``.bat`` cannot be handed to
    ``asyncio.create_subprocess_exec`` directly (Windows `CreateProcess` needs
    a real PE executable; there is no shell fallback the way
    ``subprocess.run(shell=True)`` gets one), so a caller that finds the
    `.ps1` here is expected to launch it through `powershell.exe -File`.
    """
    for d in os.environ.get("PATH", "").split(os.pathsep):
        if not d:
            continue
        p = Path(d) / f"{name}{ext}"
        if p.is_file():
            return str(p)
    return None


@dataclass
class CliRunResult:
    returncode: int
    stdout: str
    stderr: str
    timed_out: bool = False
    truncated: bool = False


async def _read_capped(stream: asyncio.StreamReader | None, limit: int) -> tuple[bytes, bool]:
    """Read a pipe up to ``limit`` bytes, then keep draining so a full pipe cannot deadlock (#455)."""
    if stream is None:
        return b"", False
    output = bytearray()
    truncated = False
    while chunk := await stream.read(8192):
        if truncated:
            continue
        space = limit - len(output)
        if len(chunk) <= space:
            output.extend(chunk)
        else:
            output.extend(chunk[:space])
            truncated = True
    return bytes(output), truncated


async def _feed_stdin(proc: "asyncio.subprocess.Process", data: bytes | None) -> None:
    """Write the prompt to stdin and close it. A child that exits (or closes
    stdin) early is not an error here — same as `communicate()`."""
    if data is None or proc.stdin is None:
        return
    try:
        proc.stdin.write(data)
        await proc.stdin.drain()
    except (BrokenPipeError, ConnectionResetError):
        # The child exited or closed stdin before reading it all: not an error here.
        pass
    finally:
        try:
            proc.stdin.close()
        except (BrokenPipeError, ConnectionResetError):
            # Already closed by the child; nothing left to release.
            pass


async def run_cli(
    argv: list[str],
    *,
    cwd: Path,
    env: dict[str, str],
    timeout: float = DEFAULT_TIMEOUT_S,
    stdin: str | None = None,
    max_stream_bytes: int = MAX_STREAM_BYTES,
    on_stdout_line: Callable[[str], None] | None = None,
    max_line_bytes: int = MAX_LINE_BYTES,
) -> CliRunResult:
    """
    Spawn ``argv`` as a subprocess — never through a shell — capture
    stdout/stderr, and enforce a hard timeout. On timeout, or if this
    coroutine itself is cancelled (e.g. the run was stopped mid-node), the
    child (and, on Windows, its whole process tree — see ``_kill``) is
    killed and reaped before returning/raising.

    Each of stdout/stderr is capped at ``max_stream_bytes`` (default
    ``MAX_STREAM_BYTES``): bytes past the cap are discarded while the pipe is
    still drained, and ``truncated`` is set when either stream hit the cap.

    ``on_stdout_line``, when given, receives each stdout line as it arrives
    (``max_line_bytes`` per line, oversize lines skipped and counted as
    truncation); ``stream_cli_stdout_lines`` builds on it so the one spawn
    below stays the only place a CLI child is started.

    ``stdin``, when given, is written to the child's stdin instead of the
    prompt ever appearing as an argv element (see SEC-1, harness Security
    Gate 2026-09-11: a prompt string starting with ``-`` is parsed by the
    target CLI as a *flag*, not data — proven exploitable via
    ``claude --settings=<hostile json>`` executing an attacker-chosen shell
    command through Claude Code's own hooks feature). When ``stdin`` is
    None the child's stdin is explicitly closed (DEVNULL), never left to
    inherit the sidecar's own stdin.
    """
    # nosemgrep: opengrep-rules.python.lang.security.audit.dangerous-asyncio-create-exec-audit
    # nosemgrep: python.lang.security.audit.dangerous-asyncio-create-exec-audit
    proc = await asyncio.create_subprocess_exec(  # nosemgrep: opengrep-rules.python.lang.security.audit.dangerous-asyncio-create-exec-audit
        *argv,
        cwd=str(cwd),
        env=env,
        stdin=asyncio.subprocess.PIPE if stdin is not None else asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    out_task = asyncio.create_task(
        _read_capped(proc.stdout, max_stream_bytes)
        if on_stdout_line is None
        else _read_lines(proc.stdout, max_stream_bytes, max_line_bytes, on_stdout_line)
    )
    err_task = asyncio.create_task(_read_capped(proc.stderr, max_stream_bytes))
    input_bytes = stdin.encode("utf-8") if stdin is not None else None
    try:
        # Feeding stdin, the exit and both drains all sit under the one
        # timeout: a child that never reads stdin, or a grandchild that keeps
        # a pipe open, cannot hold run_cli past `timeout`.
        _, _, (out, out_trunc), (err, err_trunc) = await asyncio.wait_for(
            asyncio.gather(_feed_stdin(proc, input_bytes), proc.wait(), out_task, err_task),
            timeout=timeout,
        )
        return CliRunResult(
            returncode=proc.returncode if proc.returncode is not None else -1,
            stdout=out.decode("utf-8", "replace"),
            stderr=err.decode("utf-8", "replace"),
            truncated=out_trunc or err_trunc,
        )
    except asyncio.TimeoutError:
        await _kill(proc)
        for task in (out_task, err_task):
            task.cancel()
        await asyncio.gather(out_task, err_task, return_exceptions=True)
        return CliRunResult(returncode=-1, stdout="", stderr=f"timed out after {timeout}s", timed_out=True)
    except asyncio.CancelledError:
        await _kill(proc)
        for task in (out_task, err_task):
            task.cancel()
        await asyncio.gather(out_task, err_task, return_exceptions=True)
        raise


async def _kill(proc: "asyncio.subprocess.Process") -> None:
    """Kill the child and, on Windows, its whole descendant tree.

    ``Process.kill()`` alone is ``TerminateProcess`` on the direct child
    only. For the Cursor adapter that direct child is a ``powershell.exe``
    wrapper whose real work happens in a ``node.exe`` grandchild — proven
    live (harness Security Gate, SEC-4, 2026-09-11) to survive a killed
    parent and keep running, unbounded, after this app has given up on the
    timeout. ``taskkill /T /F`` terminates the whole tree; it is a no-op
    with a nonzero exit if the process already exited, which is fine.
    The killer inherits a scrubbed env so sidecar tokens never cross (#458).
    """
    if proc.returncode is not None:
        return
    if is_windows() and proc.pid:
        try:
            killer = await asyncio.create_subprocess_exec(
                "taskkill", "/T", "/F", "/PID", str(proc.pid),
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
                env=scrub_env(),
            )
            await asyncio.wait_for(killer.wait(), timeout=5)
        except (OSError, asyncio.TimeoutError):
            pass
    try:
        proc.kill()
    except ProcessLookupError:
        return
    try:
        await asyncio.wait_for(proc.wait(), timeout=5)
    except asyncio.TimeoutError:
        pass


# ---- failure classes of a subscription CLI (R-PRV-03) ----------------------
# A closed set the run can report without echoing anything the CLI printed (I10).
CLI_SIGNIN = "cli-signin"
CLI_MISSING = "cli-missing"
CLI_TIMEOUT = "cli-timeout"
CLI_USAGE_LIMIT = "usage_limit"
CLI_ERROR = "cli-error"
CLI_FAILURES = (CLI_SIGNIN, CLI_MISSING, CLI_TIMEOUT, CLI_USAGE_LIMIT, CLI_ERROR)

# A model the user typed becomes the value of `--model` in a CLI's argv, so it
# is checked before it gets there: a CLI alias ("sonnet") or a model id
# ("gpt-5.1-codex", "openai/gpt-5", "qwen3:8b"), never a flag, a space or shell text.
CLI_MODEL_MAX_LEN = 128
_CLI_MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]*")
INVALID_CLI_MODEL = (
    "The model name is not valid: use letters, digits, '.', '-', '_', ':' or '/', "
    f"start with a letter or digit, and keep it under {CLI_MODEL_MAX_LEN + 1} characters."
)


async def _read_lines(
    stream: asyncio.StreamReader | None,
    limit: int,
    max_line_bytes: int,
    on_line: Callable[[str], None],
) -> tuple[bytes, bool]:
    """Like ``_read_capped`` but hands each complete line to ``on_line`` as it arrives.

    A line over ``max_line_bytes`` is skipped, and lines past ``limit`` total
    bytes are dropped while the pipe keeps draining (#455, #302). Returns the
    kept bytes and whether anything was dropped.
    """
    if stream is None:
        return b"", False
    pending = bytearray()
    kept = bytearray()
    truncated = False
    oversize = False

    def _emit(raw: bytes) -> None:
        nonlocal truncated
        if raw.endswith(b"\r"):
            raw = raw[:-1]
        if len(raw) > max_line_bytes or len(kept) + len(raw) + 1 > limit:
            truncated = True
            return
        kept.extend(raw)
        kept.extend(b"\n")
        on_line(raw.decode("utf-8", "replace"))

    while chunk := await stream.read(8192):
        pending.extend(chunk)
        while (nl := pending.find(b"\n")) >= 0:
            raw = bytes(pending[:nl])
            del pending[: nl + 1]
            if oversize:
                oversize = False  # tail of a line already dropped
                continue
            _emit(raw)
        if len(pending) > max_line_bytes:
            # Oversize unterminated span: drop it so it cannot grow forever.
            pending.clear()
            oversize = True
            truncated = True
    if pending and not oversize:
        _emit(bytes(pending))
    return bytes(kept), truncated


_STREAM_DONE = object()


async def stream_cli_stdout_lines(
    argv: list[str],
    *,
    cwd: Path,
    env: dict[str, str],
    timeout: float = DEFAULT_TIMEOUT_S,
    stdin: str | None = None,
    max_stream_bytes: int = MAX_STREAM_BYTES,
    max_line_bytes: int = MAX_LINE_BYTES,
) -> AsyncIterator[str | CliRunResult]:
    """Yield stdout lines as they arrive, then a final ``CliRunResult``.

    Runs through ``run_cli`` (same spawn, timeout, byte ceilings and kill on
    cancel); closing the iterator early cancels the run and kills the child.
    """
    queue: asyncio.Queue = asyncio.Queue()
    task = asyncio.create_task(
        run_cli(
            argv,
            cwd=cwd,
            env=env,
            timeout=timeout,
            stdin=stdin,
            max_stream_bytes=max_stream_bytes,
            on_stdout_line=queue.put_nowait,
            max_line_bytes=max_line_bytes,
        )
    )
    task.add_done_callback(lambda _t: queue.put_nowait(_STREAM_DONE))
    try:
        while (item := await queue.get()) is not _STREAM_DONE:
            yield item
        yield task.result()
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)


def valid_cli_model(model: str) -> bool:
    """True when ``model`` is safe as the value of a CLI's `--model` flag."""
    return 0 < len(model) <= CLI_MODEL_MAX_LEN and _CLI_MODEL.fullmatch(model) is not None


def cli_model_args(model: str) -> list[str]:
    """`--model <model>` for the argv, nothing when empty (the CLI's own default).
    Raises ValueError with fixed text, never echoing what was typed."""
    if not model:
        return []
    if not valid_cli_model(model):
        raise ValueError(INVALID_CLI_MODEL)
    return ["--model", model]


CLI_FAILURE_MESSAGES = {
    CLI_SIGNIN: "The CLI is not signed in. Sign in with the CLI, then retry.",
    CLI_MISSING: "The CLI is not installed on this machine. Install it, then retry.",
    CLI_TIMEOUT: "The CLI did not answer in time. Retry, or check that it is running.",
    CLI_USAGE_LIMIT: "The subscription usage limit was reached. It frees up at the reset time.",
    CLI_ERROR: "The CLI failed to run the request. Check it in Providers and retry.",
}

# A reset instant we stored ourselves. Anything else (free text, an address) is dropped.
_RESET_AT = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$")
_MAX_RETRY_S = 14 * 24 * 60 * 60

# Limit phrases only count at the START of a line, same rule as `_SIGNIN_LINE`.
_USAGE_LIMIT_LINE = re.compile(
    r"^\W*(?:error:?\s*)?(?:"
    r"limit reached\b"
    r"|(?:you(?:'ve| have) )?(?:hit|reached) (?:your )?(?:usage |rate )?limit\b"
    r"|usage limit\b"
    r"|out of usage\b"
    r"|rate limit(?:ed)?\b"
    r")",
    re.IGNORECASE | re.MULTILINE,
)
_ISO_IN_LINE = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})")
_CLOCK_IN_LINE = re.compile(r"\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?\b", re.IGNORECASE)


def clean_reset_at(value: object, *, now: datetime | None = None) -> str | None:
    """An ISO reset instant, or None. Never a slice of the text it was read from.

    An instant further ahead than the Retry-After cap (`_MAX_RETRY_S`) is dropped too.
    """
    if not isinstance(value, str) or not _RESET_AT.fullmatch(value):
        return None
    if "@" in value or any(ch.isspace() for ch in value):
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    current = now if now is not None else datetime.now(timezone.utc)
    if moment - _as_aware(current) > timedelta(seconds=_MAX_RETRY_S):
        return None
    return value


def _as_aware(moment: datetime) -> datetime:
    if moment.tzinfo is None:
        return moment.replace(tzinfo=timezone.utc)
    return moment


def _iso(moment: datetime, now: datetime | None = None) -> str | None:
    return clean_reset_at(_as_aware(moment).isoformat(timespec="seconds"), now=now)


def _parse_absolute(token: str) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(token.replace("Z", "+00:00"))
    except ValueError:
        return None
    return _as_aware(parsed)


def _clock_reset(hour: int, minute: int, second: int, ampm: str | None, now: datetime) -> str | None:
    if ampm:
        if not 1 <= hour <= 12:
            return None
        hour = hour % 12
        if ampm.lower() == "pm":
            hour += 12
    elif not 0 <= hour <= 23:
        return None
    if not 0 <= minute <= 59 or not 0 <= second <= 59:
        return None
    base = _as_aware(now)
    candidate = base.replace(hour=hour, minute=minute, second=second, microsecond=0)
    if candidate <= base:
        candidate += timedelta(days=1)
    return _iso(candidate, base)


def line_reset_at(line: str, now: datetime | None = None) -> str | None:
    """The reset instant on one line, rebuilt as ISO. No other characters leave the line."""
    return _reset_from_line(line, _as_aware(now or datetime.now().astimezone()))


def _reset_from_line(line: str, now: datetime) -> str | None:
    """The reset instant on this one line, rebuilt as ISO. No other characters leave."""
    absolute = _ISO_IN_LINE.search(line)
    if absolute:
        parsed = _parse_absolute(absolute.group(0))
        if parsed is not None:
            return _iso(parsed, now)
    clock = _CLOCK_IN_LINE.search(line)
    if not clock:
        return None
    second = int(clock.group(3) or 0)
    return _clock_reset(int(clock.group(1)), int(clock.group(2)), second, clock.group(4), now)


def reset_from_retry_after(value: str | None, *, now: datetime | None = None) -> str | None:
    """HTTP Retry-After (delta-seconds or HTTP-date) as an ISO instant, or None."""
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if not raw or "@" in raw:
        return None
    moment = _as_aware(now or datetime.now().astimezone())
    if raw.isdigit():
        seconds = int(raw)
        if seconds > _MAX_RETRY_S:
            return None
        return _iso(moment + timedelta(seconds=seconds), moment)
    if not _looks_like_http_date(raw):
        return None
    try:
        parsed = parsedate_to_datetime(raw)
    except (TypeError, ValueError, IndexError, OverflowError):
        return None
    if parsed is None:
        return None
    return _iso(parsed, moment)


def _looks_like_http_date(raw: str) -> bool:
    return "," in raw and ":" in raw


@dataclass(frozen=True)
class CliOutcome:
    """Closed class plus, for a usage limit, only the reset instant."""

    failure: str
    reset_at: str | None = None

# Sign-in phrases only count at the START of a line (re.M): the same words in the
# middle of a sentence - a task's own text echoed back - must not flip the class.
_SIGNIN_LINE = re.compile(
    r"^\W*(?:error:?\s*)?(?:"
    r"not (?:logged|signed) in"
    r"|invalid api key"
    r"|authentication (?:required|failed|error)"
    r"|(?:please )?(?:log|sign)[ -]?in (?:again|required)"
    r"|please (?:run|log|sign)"
    r"|session (?:has )?expired"
    r"|(?:token|credentials?) (?:has |have )?(?:expired|invalid|revoked)"
    r"|unauthorized\b"
    r")",
    re.IGNORECASE | re.MULTILINE,
)


def _limit_line(text: str) -> str | None:
    match = _USAGE_LIMIT_LINE.search(text or "")
    if not match:
        return None
    end = text.find("\n", match.start())
    return text[match.start():] if end < 0 else text[match.start():end]


def classify_cli_outcome(*, returncode: int, text: str = "", timed_out: bool = False, now: datetime | None = None) -> CliOutcome:
    """Closed class. ``text`` is only read here. A usage limit also keeps the reset instant and nothing else."""
    if timed_out:
        return CliOutcome(CLI_TIMEOUT)
    if returncode != 0:
        line = _limit_line(text or "")
        if line is not None:
            reset = _reset_from_line(line, _as_aware(now or datetime.now().astimezone()))
            return CliOutcome(CLI_USAGE_LIMIT, reset_at=reset)
        if _SIGNIN_LINE.search(text or ""):
            return CliOutcome(CLI_SIGNIN)
    return CliOutcome(CLI_ERROR)


def classify_cli_failure(*, returncode: int, text: str = "", timed_out: bool = False) -> str:
    """Closed failure class from the exit code plus anchored phrases in ``text``.

    ``text`` is only read here, never returned."""
    return classify_cli_outcome(returncode=returncode, text=text, timed_out=timed_out).failure


def failure_result(*, returncode: int, text: str, fallback_error: str = "", timed_out: bool = False) -> AdapterResult:
    """An adapter result for a CLI failure.

    When ``failure`` is set, ``error`` is always ``CLI_FAILURE_MESSAGES[failure]`` — never raw stderr
    or a JSON payload field. ``fallback_error`` is accepted for call-site compatibility and ignored.
    """
    outcome = classify_cli_outcome(returncode=returncode, text=text, timed_out=timed_out)
    return AdapterResult(
        content="",
        error=CLI_FAILURE_MESSAGES[outcome.failure],
        failure=outcome.failure,
        reset_at=(outcome.reset_at or "") if outcome.failure == CLI_USAGE_LIMIT else "",
    )


class CliFailure(RuntimeError):
    """A CLI-backed adapter failed. Carries only the closed class; ``str()`` is a
    fixed message, so nothing the CLI printed can travel with it. ``reset_at`` is
    an ISO instant for a usage limit, or None."""

    def __init__(self, failure: str = CLI_ERROR, *, reset_at: str | None = None) -> None:
        self.failure = failure if failure in CLI_FAILURES else CLI_ERROR
        self.reset_at = clean_reset_at(reset_at) if self.failure == CLI_USAGE_LIMIT else None
        super().__init__(CLI_FAILURE_MESSAGES[self.failure])


class CliMissing(CliFailure, FileNotFoundError):
    """The CLI binary is not on PATH (still a FileNotFoundError for older callers)."""

    def __init__(self) -> None:
        CliFailure.__init__(self, CLI_MISSING)


# No single CLI turn comes near this; a larger figure is a malformed report,
# not a count to charge against the ceiling.
MAX_REPORTED_TOKENS = 10**9


def _reported_part(usage: dict, snake: str, camel: str) -> int | None:
    """One in/out part, or None when that key is missing or unusable."""
    if snake not in usage and camel not in usage:
        return None
    value = usage.get(snake, usage.get(camel))
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if value < 0 or value > MAX_REPORTED_TOKENS:
        return None
    return int(value)


def reported_usage(usage: object) -> dict | None:
    """`{"tokens", "input_tokens"?, "output_tokens"?}` from a CLI usage object,
    or None when nothing usable was reported. Never invents a missing half as
    0 just to fill the split (#300)."""
    if not isinstance(usage, dict):
        return None
    input_tokens = _reported_part(usage, "input_tokens", "inputTokens")
    output_tokens = _reported_part(usage, "output_tokens", "outputTokens")
    if input_tokens is None and output_tokens is None:
        return None
    # A malformed half poisons the whole report — same rule as before (#418).
    if ("input_tokens" in usage or "inputTokens" in usage) and input_tokens is None:
        return None
    if ("output_tokens" in usage or "outputTokens" in usage) and output_tokens is None:
        return None
    total = (input_tokens or 0) + (output_tokens or 0)
    if total <= 0 or total > MAX_REPORTED_TOKENS:
        return None
    out: dict = {"tokens": total}
    if input_tokens is not None:
        out["input_tokens"] = input_tokens
    if output_tokens is not None:
        out["output_tokens"] = output_tokens
    return out


def reported_tokens(usage: object) -> int:
    """Input + output tokens a CLI reported, in snake_case (claude, codex) or
    camelCase (cursor-agent). 0 when nothing usable was reported (not a dict,
    a bool, a string, negative, NaN/Inf, or above ``MAX_REPORTED_TOKENS``): the
    caller then keeps its honest length estimate instead of an invented count."""
    parts = reported_usage(usage)
    return int(parts["tokens"]) if parts else 0


def apply_reported_usage(result: AdapterResult, usage: object) -> None:
    """Copy a CLI usage report onto an AdapterResult, including the in/out split."""
    parts = reported_usage(usage)
    if not parts:
        return
    result.tokens_used = int(parts["tokens"])
    if "input_tokens" in parts:
        result.input_tokens = int(parts["input_tokens"])
    if "output_tokens" in parts:
        result.output_tokens = int(parts["output_tokens"])


def reported_model(value: object, fallback: str = "") -> str:
    """The effective model a CLI named, when it is a well-formed model id;
    otherwise the model that was requested (possibly empty). A malformed
    value never travels to events, the ledger or the UI."""
    if isinstance(value, str) and valid_cli_model(value):
        return value
    return fallback or ""


async def completed_result_events(adapter, prompt: str, config) -> AsyncIterator[dict]:
    """`stream_events` for a single-shot CLI: one completed answer, then the
    usage and effective model the CLI itself reported (#418). No usage event
    when the CLI reported no tokens — the engine then marks its count as an
    estimate. A failure raises `CliFailure` with only the closed class.
    When the CLI split input/output, those travel on the usage event too (#300)."""
    yield {"kind": "phase", "phase": "writing", "detail": config.model or config.adapter}
    result = await adapter.invoke(prompt, config)
    if result.error:
        raise CliFailure(result.failure, reset_at=result.reset_at or None)
    yield {"kind": "text", "text": result.content}
    if result.tokens_used > 0:
        usage: dict = {"kind": "usage", "tokens": result.tokens_used, "model": result.model}
        if result.input_tokens is not None:
            usage["input_tokens"] = result.input_tokens
        if result.output_tokens is not None:
            usage["output_tokens"] = result.output_tokens
        yield usage
