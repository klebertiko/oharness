"""
Cursor CLI adapter — rides the local ``cursor-agent`` CLI's own subscription
login (Cursor Pro) instead of a metered API key.

Cursor's catalog entry advertises ``agent`` capability only, never ``chat``
(`backend/adapters/catalog.py`): "Cursor publishes no chat-completions
endpoint — its API runs agents, not models." An LLM node cannot target this
connection; only a Delegate node can. That distinction matters for the
security posture here and is the opposite call from the Claude CLI adapter:

  * `cli_claude.ClaudeCliAdapter` disables every tool (`--tools ""`) because
    it fronts a chat completion and must not have side effects.
  * This adapter leaves cursor-agent's tools ON, because running a delegated
    task *is* letting it read/write files and run commands — that is the
    product it is. The blast radius is contained by other means instead: a
    pinned, app-controlled cwd (never an arbitrary or caller-influenced
    directory), a scrubbed env, `--sandbox enabled`, and a hard timeout.

``-p/--print`` is documented by ``cursor-agent --help`` as having "access to
all tools, including write and shell." Running it headlessly also requires
``--force`` (cursor-agent's own docs: "allow commands unless explicitly
denied") — without it, any tool call that would normally prompt for approval
has nobody to answer and the process hangs until this module's own timeout
kills it. `--trust` is required for the same reason: cursor-agent's workspace
trust prompt is interactive-only, and headless has no interactive session to
answer it. Passing `--trust`/`--force` unattended is only safe because cwd is
never arbitrary — see `cli_shared.resolve_cwd`.

**This combination (`--force` + `--trust`, tools left on) is the one part of
this change that genuinely grants a spawned process real file/shell access on
this machine.** It is scoped by cwd pinning, env scrubbing, sandbox mode, and
a timeout, but it has not been exercised end-to-end against a real delegated
task in this review (the verifying account was over its Cursor usage quota at
review time — see the task summary). Flagged for explicit human sign-off
before this ships.

argv/cwd/env review, same discipline as the Claude adapter:

  * argv is a literal list handed to ``asyncio.create_subprocess_exec``
    (`cli_shared.run_cli`) — the prompt is one argv element, never
    interpolated into a shell string.
  * cwd is resolved via `cli_shared.resolve_cwd`.
  * env is `cli_shared.scrub_env()` — no inherited secrets, no
    ``CURSOR_API_KEY``.
  * every spawn is timeboxed and killed on timeout/cancellation.

Native Windows remains blocked by SEC-2 because Cursor's sandbox helper is
disabled there. On Windows this adapter instead invokes the Linux CLI inside
WSL2, where ``--sandbox enabled`` has a real filesystem boundary. ``wsl.exe``
and the Linux executable receive a literal argv list (no shell string), while
the prompt continues to travel only through stdin. Elsewhere `cursor-agent`
is invoked directly.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from typing import Any, AsyncIterator, Callable, Coroutine

from .base import AdapterConfig, AdapterResult, AgentAdapter, ProbeResult
from .cli_shared import (
    CliFailure,
    CliMissing,
    CliRunResult,
    failure_result,
    completed_result_events,
    reported_model,
    reported_tokens,
    cli_model_args,
    default_cli_cwd,
    find_cli,
    is_windows,
    resolve_cwd,
    run_cli,
    scrub_env,
)

CLI_NAME = "cursor-agent"
# Delegated tasks run real tools and can take much longer than a chat turn.
DEFAULT_TIMEOUT_S = 600.0

# cursor-agent has no --system-prompt flag; fold instructions into stdin
# with a delimiter so they stay distinct from the untrusted user prompt
# (same SEC-10/SEC-11 posture as cli_codex). Required so Flow's layer A
# preamble (and any node system_prompt) actually reaches the process.
_SYSTEM_PROMPT_DELIMITER = "\n\n---\nEnd of system instructions. User message follows:\n---\n\n"

Runner = Callable[..., Coroutine[Any, Any, CliRunResult]]

WSL_DISTRO = "Ubuntu-24.04"
# Distro names and Linux home paths accepted into argv — never interpolated into a shell (#460).
_WSL_DISTRO_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_WSL_HOME_OK = re.compile(r"^/[A-Za-z0-9._/-]{1,200}$")
_WSL_DETECT_TIMEOUT_S = 3.0
_WSL_DETECT_CACHE_S = 30.0
# (checked_at, prefix); a mutable holder so callers never rebind a module global.
_wsl_prefix_cache: dict[str, tuple[float, list[str] | None]] = {}


def _safe_wsl_distro(raw: str) -> str | None:
    return raw if _WSL_DISTRO_OK.fullmatch(raw) else None


def _safe_wsl_home(raw: str) -> str | None:
    if not _WSL_HOME_OK.fullmatch(raw) or ".." in raw or "//" in raw:
        return None
    return raw


def _wsl_agent_path(linux_home: str) -> str:
    return f"{linux_home}/.local/bin/cursor-agent"


def _cursor_present_in_wsl(wsl: str, distro: str, agent_path: str) -> bool:
    """True when ``agent_path`` is executable inside ``distro``.

    The probe goes through the one audited spawn point, `cli_shared.run_cli`
    (argv list, no shell, scrubbed env, capped output, timeout and kill), on a
    private event loop in a worker thread, so it is safe from sync code and from
    inside a running loop. Only the exit code is read.
    """
    argv = [wsl, "-d", distro, "--", "test", "-x", agent_path]

    def probe() -> bool:
        result = asyncio.run(
            run_cli(argv, cwd=default_cli_cwd(), env=scrub_env(), timeout=_WSL_DETECT_TIMEOUT_S)
        )
        return result.returncode == 0 and not result.timed_out

    pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="wsl-probe")
    try:
        return pool.submit(probe).result(timeout=_WSL_DETECT_TIMEOUT_S + 2.0)
    except (OSError, RuntimeError, FutureTimeout):
        return False
    finally:
        pool.shutdown(wait=False)


def _windows_wsl_prefix(*, force_refresh: bool = False) -> list[str] | None:
    """Run Cursor in WSL2, where its Linux filesystem sandbox is real.

    The Linux executable is invoked directly (no shell); prompts still travel
    over stdin. Native Windows cursor-agent is intentionally never returned
    because SEC-2 remains true for that runtime. The binary must exist inside
    the distro before we report installed=true (#460).
    """
    now = time.monotonic()
    cached = _wsl_prefix_cache.get("value")
    if (
        not force_refresh
        and cached is not None
        and now - cached[0] < _WSL_DETECT_CACHE_S
    ):
        return cached[1]

    wsl = find_cli("wsl") or find_cli("wsl.exe")
    prefix: list[str] | None = None
    if wsl:
        distro_raw = (
            os.environ.get("OHARNESS_CURSOR_WSL_DISTRO")
            or os.environ.get("OPENHARNESS_CURSOR_WSL_DISTRO")  # legacy name
            or WSL_DISTRO
        )
        windows_user = os.environ.get("USERNAME", "")
        home_raw = (
            os.environ.get("OHARNESS_CURSOR_WSL_HOME")
            or os.environ.get("OPENHARNESS_CURSOR_WSL_HOME")  # legacy name
            or f"/home/{windows_user}"
        )
        distro = _safe_wsl_distro(distro_raw)
        linux_home = _safe_wsl_home(home_raw)
        if distro and linux_home:
            agent_path = _wsl_agent_path(linux_home)
            if _cursor_present_in_wsl(wsl, distro, agent_path):
                prefix = [wsl, "-d", distro, "--", agent_path]

    _wsl_prefix_cache["value"] = (now, prefix)
    return prefix


def _invocation_prefix() -> list[str] | None:
    """Argv prefix that launches cursor-agent, or None if it cannot be found."""
    if is_windows():
        return _windows_wsl_prefix()
    direct = find_cli(CLI_NAME)
    return [direct] if direct else None


def _clear_wsl_prefix_cache() -> None:
    """Test helper: drop the short-lived WSL detection cache."""
    _wsl_prefix_cache.clear()


class CursorCliAdapter(AgentAdapter):
    """Agent-only. Tool execution stays on; see module docstring for why that
    is safe here and not in the Claude chat adapter.

    ``runner`` is injectable so tests can assert on argv/cwd/env without
    starting a process — the default is the real `cli_shared.run_cli`.
    """

    def __init__(self, *, runner: Runner = run_cli, timeout: float = DEFAULT_TIMEOUT_S) -> None:
        self._runner = runner
        self._timeout = timeout

    def cli_argv_prefix(self) -> list[str] | None:
        """Argv prefix that launches this CLI, or None when it is not installed.
        Detection (``runtime/cli_detect.py``) appends ``--version`` to it."""
        return _invocation_prefix()

    def _prefix(self) -> list[str]:
        prefix = _invocation_prefix()
        if not prefix:
            raise CliMissing()
        return prefix

    def build_argv(self, config: AdapterConfig) -> list[str]:
        # Prompt is not here — see `invoke()`. SEC-1 (harness Security Gate,
        # 2026-09-11): a prompt starting with "-" is parsed as a flag when
        # passed positionally, proven exploitable against the Claude CLI and
        # flagged as "same class" here. Read from stdin instead.
        argv = [
            *self._prefix(),
            "-p",
            "--output-format",
            "json",
            "--trust",  # cwd is app-pinned (see cli_shared.resolve_cwd) — safe to trust unattended
            "--force",  # headless: nobody can answer an interactive approval prompt
            # Hardcoded, not caller-configurable. Native Windows remains
            # blocked by SEC-2; the Windows route runs this inside WSL2.
            "--sandbox",
            "enabled",
        ]
        argv += cli_model_args(config.model)
        return argv

    def _windows_gate(self) -> str | None:
        """SEC-2 (harness Security Gate, 2026-09-11): `--sandbox enabled`
        provides no filesystem isolation in the native Windows CLI — confirmed from
        cursor-agent's own bundled source (`isSandboxHelperSupported()`
        returns false unconditionally on win32; the shipped default map sets
        `sandbox_force_disable_win32: true`). Combined with `--force --trust`
        (required for headless use), a delegated task on this platform has
        real, unsandboxed file/shell access. Native execution therefore stays
        blocked. Windows is allowed only when `_windows_wsl_prefix()` can route
        the task to Cursor's Linux CLI under WSL2.
        """
        if is_windows() and _windows_wsl_prefix() is None:
            return (
                "Cursor delegation on Windows requires Cursor Agent inside WSL2 "
                "because the native Windows CLI has no filesystem sandbox (SEC-2). "
                "Install cursor-agent in Ubuntu-24.04 and sign in there, or set "
                "OHARNESS_CURSOR_WSL_DISTRO to a prepared distribution."
            )
        return None

    async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
        gate = self._windows_gate()
        if gate:
            return AdapterResult(content="", error=gate, failure="cli-error")
        argv = self.build_argv(config)
        cwd = resolve_cwd(config.extra.get("cwd"), root=config.extra.get("cwd_root"))
        env = scrub_env()
        timeout = float(config.extra.get("timeout_s", self._timeout))
        # SEC-10/SEC-11: no CLI system-prompt flag; delimited stdin fold-in
        # so Flow preamble and node constraints are not silently dropped.
        stdin_text = (
            f"{config.system_prompt}{_SYSTEM_PROMPT_DELIMITER}{prompt}"
            if config.system_prompt
            else prompt
        )
        result = await self._runner(argv, cwd=cwd, env=env, timeout=timeout, stdin=stdin_text)

        if result.timed_out:
            return AdapterResult(content="", error=f"cursor-agent timed out after {timeout:.0f}s", failure="cli-timeout")
        if result.returncode != 0:
            return failure_result(
                returncode=result.returncode,
                text=result.stderr,
                fallback_error=_last_line(result.stderr) or f"cursor-agent exited {result.returncode}",
            )

        return _parse_result(result.stdout, model=config.model)

    async def stream(self, prompt: str, config: AdapterConfig) -> AsyncIterator[str]:
        # cursor-agent's --output-format json is a single completed result in
        # print mode; --output-format stream-json exists but its event shape
        # is unverified in this review (see module docstring). One completed
        # chunk is a true and reasonable stream for now.
        result = await self.invoke(prompt, config)
        if result.error:
            raise CliFailure(result.failure, reset_at=result.reset_at or None)
        yield result.content

    async def stream_events(self, prompt: str, config: AdapterConfig) -> AsyncIterator[dict]:
        async for event in completed_result_events(self, prompt, config):
            yield event

    async def probe(self, config: AdapterConfig) -> ProbeResult:
        gate = self._windows_gate()
        if gate:
            return ProbeResult(ok=False, health="setup", code="platform_unsupported", detail=gate)

        prefix = _invocation_prefix()
        if not prefix:
            return ProbeResult(
                ok=False,
                health="setup",
                code="not_installed",
                detail="cursor-agent CLI not found on PATH. Install it, then run `cursor-agent login`.",
            )

        cwd = resolve_cwd(config.extra.get("cwd"), root=config.extra.get("cwd_root"))
        env = scrub_env()
        # `status --format json` reads the local session; it never spends
        # model usage (verified live — see task summary).
        result = await self._runner([*prefix, "status", "--format", "json"], cwd=cwd, env=env, timeout=15)

        if result.timed_out:
            return ProbeResult(ok=False, health="fault", code="timeout", detail="cursor-agent did not respond to `status`.")
        if result.returncode != 0:
            return ProbeResult(
                ok=False,
                health="fault",
                code="error",
                detail=_last_line(result.stderr) or f"cursor-agent status exited {result.returncode}.",
            )

        try:
            status = json.loads(result.stdout)
            if not isinstance(status, dict):
                raise ValueError("not an object")
        except (json.JSONDecodeError, ValueError):
            return ProbeResult(ok=False, health="fault", code="error", detail="cursor-agent status returned unreadable output.")

        if not status.get("isAuthenticated"):
            return ProbeResult(
                ok=False,
                health="setup",
                code="not_logged_in",
                detail="cursor-agent CLI is installed but not logged in. Run `cursor-agent login`.",
            )

        user = status.get("userInfo") or {}
        email = user.get("email", "")
        facts = [
            f for f in [
                ("account", email, "dim"),
                ("cli", f"{CLI_NAME} · on PATH", "signal"),
            ]
            if f[1]
        ]
        return ProbeResult(
            ok=True,
            health="live",
            detail=f"Logged in as {email or 'unknown'}. Delegation only — no completion endpoint exists.",
            facts=facts,
        )


def _parse_result(stdout: str, *, model: str = "") -> AdapterResult:
    """
    Extract completion text from cursor-agent's ``--output-format json``.

    Re-checked 2026-11-19 (#512): still not observed — the local CLI was not
    signed in, so no successful run was available. Usage and model are therefore
    read only when present and well-formed; anything else is ignored and the
    step falls back to an estimate and the requested model.

    The exact success shape was not observed live in this review — the
    verifying account was over its Cursor usage quota (a real, subscription
    -only response: "You've saved $497 on API model usage this month with
    Pro"), which proved the spawn/auth/argv path end-to-end but not the
    result payload's field names. This checks the field names Cursor's own
    docs and the Claude Code CLI's own ``result`` convention suggest, then
    falls back to raw stdout rather than silently returning nothing. Flagged
    for a human to confirm against a real successful run.
    """
    try:
        payload = json.loads(stdout)
    except json.JSONDecodeError:
        return AdapterResult(content=stdout.strip())

    if isinstance(payload, dict):
        if payload.get("is_error") or payload.get("error"):
            reported = str(payload.get("error") or payload.get("result") or "cursor-agent reported an error")
            return failure_result(returncode=1, text=reported, fallback_error=reported)
        for key in ("result", "output", "text", "message", "response"):
            value = payload.get(key)
            if isinstance(value, str) and value:
                # usage/model are taken only when cursor-agent reports them;
                # their shape is unverified against a real run (see above).
                return AdapterResult(
                    content=value,
                    tokens_used=reported_tokens(payload.get("usage")),
                    model=reported_model(payload.get("model"), model),
                )
        # Valid JSON, no error flag, but none of the known content keys held
        # a non-empty string. Silently returning raw stdout here (SEC P3-3,
        # harness Security Gate 2026-09-11) would let an unrecognised
        # response shape — or a genuinely empty success — pass downstream as
        # if it were real content. Fail loud instead; the exact shape is
        # still unverified against a real successful run (see module
        # docstring), so a human should see this rather than have it hidden.
        return AdapterResult(
            content="",
            error="cursor-agent returned JSON with no recognised result field — response shape unverified, not treating as success.",
            failure="cli-error",
        )

    return AdapterResult(content=stdout.strip())


def _last_line(text: str) -> str:
    stripped = text.strip()
    return stripped.splitlines()[-1] if stripped else ""
