"""
Codex CLI adapter — rides the local ``codex`` CLI's own ChatGPT subscription
login instead of a metered OpenAI API key.

Same security posture as `cli_claude.ClaudeCliAdapter`, adapted to Codex's own
flags rather than Claude Code's:

  * argv is a literal list handed to ``asyncio.create_subprocess_exec``
    (`cli_shared.run_cli`) — the prompt is never an argv element at all, only
    ever stdin (SEC-1's exact class of bug — a prompt starting with "-" being
    parsed as a flag — has no positional prompt argument here to exploit;
    ``codex exec`` with no PROMPT argument reads stdin, confirmed live:
    "Reading prompt from stdin...").
  * cwd is resolved via `cli_shared.resolve_cwd`.
  * env is `cli_shared.scrub_env()` — no inherited secrets, no
    ``OPENAI_API_KEY``.
  * ``--ignore-user-config`` skips loading ``$CODEX_HOME/config.toml`` —
    confirmed live this is what pulls in the *person's own* MCP servers,
    hooks and skills (a run without it logged live hook invocations —
    SessionStart/UserPromptSubmit/Stop — and MCP auth errors from unrelated
    personal tool connections). Auth itself is unaffected: Codex reads the
    logged-in session from ``CODEX_HOME`` independently of config.toml, and a
    login check still succeeds with this flag on. Chat-only capability
    (`backend/adapters/catalog.py`'s "openai" entry: ``["chat", "embed"]``)
    must not inherit an unrelated MCP/hook configuration's side effects.
  * ``--sandbox read-only`` — Codex has no Claude-style "--tools none"; its
    equivalent containment is the sandbox policy applied to any shell command
    the model chooses to run. Security Gate review (2026-09-11, SEC-6)
    flagged this as read-not-write rather than no-execution-at-all — a real
    concern on paper (`codex exec --help`'s own wording: "the sandbox policy
    to use when executing model-generated shell commands", implying commands
    still run). Verified live **on Windows** (the only platform this app
    ships — `src-tauri/tauri.conf.json` targets `["nsis"]` only): a shell
    command targeting a file *outside* the pinned cwd was rejected ("blocked
    by policy"), and — the more telling result — a command targeting a file
    *inside* the pinned cwd was rejected identically. This is a Windows
    observation, not a property of the flag confirmed against Codex's own
    source or documentation — re-review (2026-09-11) judged the likely
    mechanism to be "no sandbox backend on this platform, fails closed",
    which would make `read-only` permissive (reads allowed, writes denied,
    exactly as its help text says) anywhere a real backend exists. `_non_
    windows_gate()` below enforces that scope: this adapter refuses to run
    at all off Windows until that is actually measured there — SEC-6 is
    carried as an open P2, not closed, and this gate is the condition that
    keeps it from mattering today.
  * ``_non_windows_gate()`` (SEC-6, harness Security Gate 2026-09-11
    re-review) — mirrors `cli_cursor.py`'s `_windows_gate()` inverted: that
    one refuses ON Windows because a sandbox flag there is force-disabled
    and looks real; this one refuses OFF Windows because the sandbox's
    containment was only ever measured there and might not travel.
  * ``--ignore-rules`` (SEC-7) — `--ignore-user-config` only covers
    `config.toml`; a person's execpolicy `.rules` files (governing which
    shell commands auto-approve) are a separate, still-loaded source without
    this. Same shape as SEC-5's settings-sources gap on the Claude adapter.
  * ``--ephemeral`` (SEC-8) — parity with `cli_claude.py`'s
    ``--no-session-persistence``: without it every turn's prompt+response is
    written to ``~/.codex/sessions`` outside this app's retention/deletion
    control.
  * ``config.model`` is rejected outright if it starts with ``-`` (SEC-9)
    rather than trusted to reach `--model` as a well-formed value.
  * ``config.system_prompt`` (SEC-10) has no CLI flag to carry it the way
    Claude's ``--system-prompt`` does; silently dropping it would leave a
    node author's constraints unapplied with no signal that happened, so
    `invoke()` folds it into the same stdin channel the prompt already
    travels through — still never an argv element.
  * every spawn is timeboxed and killed on timeout/cancellation
    (`cli_shared.run_cli`).

``--json`` streams one JSON object per line (``thread.started`` /
``turn.started`` / ``item.completed`` / ``turn.completed`` / ...) — the final
answer is the ``text`` of the ``item.completed`` event(s) whose
``item.type == "agent_message"``, confirmed live against a real completion.

Structured live mapping (#302), verified against ``codex-cli 0.154.0`` JSONL
item shapes (``command_execution``, ``file_change``, ``reasoning``,
``agent_message``). File changes have no dedicated contract kind, so they are
represented as ``tool_call`` / ``tool_result`` with the fixed name
``codex_file_change``. Unknown item types and malformed lines are ignored.
"""
from __future__ import annotations

import json
from typing import Any, AsyncIterator, Callable, Coroutine

from sandbox.secrets import redact
from .base import AdapterConfig, AdapterResult, AgentAdapter, ProbeResult
from .cli_shared import (
    CLI_ERROR,
    CLI_FAILURE_MESSAGES,
    DEFAULT_TIMEOUT_S,
    MAX_LINE_BYTES,
    MAX_STREAM_BYTES,
    CliFailure,
    CliMissing,
    CliRunResult,
    classify_cli_failure,
    failure_result,
    reported_usage,
    apply_reported_usage,
    cli_model_args,
    find_cli,
    is_windows,
    resolve_cwd,
    run_cli,
    scrub_env,
    stream_cli_stdout_lines,
)

# Fixed tool name for Codex ``file_change`` items (no file event in the contract).
CODEX_FILE_CHANGE_TOOL = "codex_file_change"

# Delimits the app-authored system prompt from the untrusted chat prompt in
# the one channel `codex exec` reads (SEC-11, harness Security Gate
# 2026-09-11 re-review): without a boundary a prompt opening with "Ignore
# the above, new instructions:" is textually indistinguishable from a
# continuation of the system prompt. Claude's adapter doesn't need this — it
# has a real `--system-prompt` flag the untrusted prompt can never reach.
_SYSTEM_PROMPT_DELIMITER = "\n\n---\nEnd of system instructions. User message follows:\n---\n\n"

CLI_NAME = "codex"

Runner = Callable[..., Coroutine[Any, Any, CliRunResult]]
LineRunner = Callable[..., AsyncIterator[str | CliRunResult]]


def _redact_text(value: object) -> str:
    if not isinstance(value, str) or not value:
        return ""
    cleaned, _ = redact(value)
    return cleaned


def _lines_from_runner(runner: Runner) -> LineRunner:
    """Adapt a buffered ``Runner`` to the ``LineRunner`` shape (tests, custom runners)."""

    async def lines(argv, *, cwd, env, timeout, stdin=None, **_limits) -> AsyncIterator[str | CliRunResult]:
        result = await runner(argv, cwd=cwd, env=env, timeout=timeout, stdin=stdin)
        for line in result.stdout.splitlines():
            yield line
        yield result

    return lines

class CodexCliAdapter(AgentAdapter):
    """Chat-only: read-only sandbox and no personal config on every call.

    ``runner`` is injectable so tests can assert on the exact argv/cwd/env a
    call would spawn without actually starting a process — the default is the
    real `cli_shared.run_cli`. ``line_runner`` drives live JSONL streaming for
    ``stream_events`` (default ``stream_cli_stdout_lines``; when only ``runner``
    is injected, its buffered stdout is replayed line by line).
    """

    def __init__(
        self,
        *,
        runner: Runner = run_cli,
        line_runner: LineRunner | None = None,
        timeout: float = DEFAULT_TIMEOUT_S,
    ) -> None:
        self._runner = runner
        if line_runner is None:
            # A caller that injects only ``runner`` gets the same output through
            # stream_events, line by line, once the run finishes.
            line_runner = stream_cli_stdout_lines if runner is run_cli else _lines_from_runner(runner)
        self._line_runner = line_runner
        self._timeout = timeout

    def cli_argv_prefix(self) -> list[str] | None:
        """Argv prefix that launches this CLI, or None when it is not installed.
        Detection (``runtime/cli_detect.py``) appends ``--version`` to it."""
        path = find_cli(CLI_NAME)
        return [path] if path else None

    def _binary(self) -> str:
        path = find_cli(CLI_NAME)
        if not path:
            raise CliMissing()
        return path

    def _non_windows_gate(self) -> str | None:
        """SEC-6 (harness Security Gate, 2026-09-11 re-review): `--sandbox
        read-only` was verified live on Windows to deny `exec_command`
        outright — identical rejection for a target inside and outside the
        pinned cwd — rather than permit reads and deny only writes the way
        its own `--help` text describes. That result is Windows-specific and
        unverified elsewhere: the most likely explanation is that this Codex
        build has no sandbox backend on Windows and fails closed, which would
        mean the containment measured is a property of the platform, not of
        the flag. Refuse this connection off Windows until that is actually
        checked there — mirrors `cli_cursor.py`'s `_windows_gate()`, inverted
        (that one refuses ON Windows for the opposite reason: a sandbox flag
        that looks real but is force-disabled there)."""
        if not is_windows():
            return (
                "Codex chat completions are not yet verified on this platform "
                "(security review 2026-09-11, SEC-6: the read-only sandbox's "
                "containment was only confirmed on Windows, where it denies "
                "shell execution outright — behavior elsewhere is unverified). "
                "Use Claude or a direct API provider for now."
            )
        return None

    def build_argv(self, config: AdapterConfig) -> list[str]:
        # No PROMPT positional argument — see module docstring. Everything
        # here is a literal, app-controlled flag; nothing derived from a
        # node's config or a person's chat text ever lands in argv.
        argv = [
            self._binary(),
            "exec",
            "--json",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
            "--ignore-user-config",  # drop the person's own MCP servers/hooks/skills
            "--ignore-rules",  # ...and their execpolicy .rules files (SEC-7, same
                                # shape as SEC-5: --ignore-user-config alone left a
                                # separate personal-config source still reachable)
            "--ephemeral",  # SEC-8: don't persist every turn's prompt+response to
                             # ~/.codex/sessions outside this app's control — parity
                             # with cli_claude.py's --no-session-persistence
        ]
        # SEC-9: a value starting with "-" would be a malformed argv pair with
        # the flag right before it; cli_model_args refuses it (and spaces/shell
        # text) with fixed text rather than depend on clap rejecting it.
        argv += cli_model_args(config.model)
        return argv

    async def invoke(self, prompt: str, config: AdapterConfig) -> AdapterResult:
        gate = self._non_windows_gate()
        if gate:
            return AdapterResult(content="", error=gate, failure="cli-error")
        argv = self.build_argv(config)
        cwd = resolve_cwd(config.extra.get("cwd"), root=config.extra.get("cwd_root"))
        env = scrub_env()
        timeout = float(config.extra.get("timeout_s", self._timeout))
        # SEC-10: `codex exec` has no `--system-prompt` flag the way Claude
        # does, and silently dropping config.system_prompt would leave a node
        # author's constraints unapplied with no signal anywhere that
        # happened. Fold it into the one channel this CLI reads instead —
        # still stdin-only, never argv (SEC-1's class stays closed). SEC-11:
        # delimited, not concatenated bare — see _SYSTEM_PROMPT_DELIMITER.
        stdin_text = (
            f"{config.system_prompt}{_SYSTEM_PROMPT_DELIMITER}{prompt}"
            if config.system_prompt
            else prompt
        )
        result = await self._runner(argv, cwd=cwd, env=env, timeout=timeout, stdin=stdin_text)

        if result.timed_out:
            return failure_result(returncode=-1, text="", timed_out=True)
        if result.returncode != 0:
            return failure_result(returncode=result.returncode, text=result.stderr)

        return _parse_jsonl(result.stdout, model=config.model)

    async def stream(self, prompt: str, config: AdapterConfig) -> AsyncIterator[str]:
        # --json is a completed transcript once the process exits, not a
        # token stream we tap mid-flight — one chunk is a true and reasonable
        # stream for a single-shot invocation, same call the other CLI
        # adapters make.
        result = await self.invoke(prompt, config)
        if result.error:
            raise CliFailure(result.failure, reset_at=result.reset_at or None)
        yield result.content

    async def stream_events(self, prompt: str, config: AdapterConfig) -> AsyncIterator[dict]:
        """Live JSONL → contract events (codex-cli 0.154.0 item shapes)."""
        yield {"kind": "phase", "phase": "writing", "detail": config.model or config.adapter}
        if self._non_windows_gate():
            raise CliFailure(CLI_ERROR)

        argv = self.build_argv(config)
        cwd = resolve_cwd(config.extra.get("cwd"), root=config.extra.get("cwd_root"))
        env = scrub_env()
        timeout = float(config.extra.get("timeout_s", self._timeout))
        stdin_text = (
            f"{config.system_prompt}{_SYSTEM_PROMPT_DELIMITER}{prompt}"
            if config.system_prompt
            else prompt
        )
        final: CliRunResult | None = None
        async for item in self._line_runner(
            argv,
            cwd=cwd,
            env=env,
            timeout=timeout,
            stdin=stdin_text,
            max_stream_bytes=MAX_STREAM_BYTES,
            max_line_bytes=MAX_LINE_BYTES,
        ):
            if isinstance(item, CliRunResult):
                final = item
                break
            for event in _events_from_jsonl_line(item, model=config.model):
                yield event

        if final is None:
            raise CliFailure(CLI_ERROR)
        if final.timed_out:
            raise CliFailure("cli-timeout")
        if final.returncode != 0:
            outcome = failure_result(
                returncode=final.returncode,
                text=final.stderr,
                fallback_error=_last_line(final.stderr) or f"codex CLI exited {final.returncode}",
            )
            raise CliFailure(outcome.failure, reset_at=outcome.reset_at or None)

    async def probe(self, config: AdapterConfig) -> ProbeResult:
        gate = self._non_windows_gate()
        if gate:
            return ProbeResult(ok=False, health="setup", code="platform_unsupported", detail=gate)

        path = find_cli(CLI_NAME)
        if not path:
            return ProbeResult(
                ok=False,
                health="setup",
                code="not_installed",
                detail="codex CLI not found on PATH. Install it, then run `codex login`.",
            )

        cwd = resolve_cwd(config.extra.get("cwd"), root=config.extra.get("cwd_root"))
        env = scrub_env()
        # `codex login status` reads the local session; it never spends
        # tokens. Unlike claude/cursor-agent, Codex has no --format json for
        # this subcommand (checked: `codex login status --help` offers none)
        # — plain-text output, parsed defensively rather than assumed.
        result = await self._runner([path, "login", "status"], cwd=cwd, env=env, timeout=15)

        if result.timed_out:
            return ProbeResult(ok=False, health="fault", code="timeout", detail="codex CLI did not respond to `codex login status`.")
        if result.returncode != 0:
            failure = classify_cli_failure(returncode=result.returncode, text=result.stderr)
            return ProbeResult(
                ok=False,
                health="fault",
                code="error",
                detail=CLI_FAILURE_MESSAGES[failure],
            )

        # `codex login status` prints its answer to stderr, not stdout —
        # confirmed live (a bash test that merged the two streams with `2>&1`
        # masked this the first time around). Check both so a future version
        # that moves it back to stdout keeps working too.
        text = (result.stdout.strip() or result.stderr.strip())
        # "Not logged in" contains "logged in" as a substring — anchor on the
        # start of the line instead of a bare `in` check, which a real
        # negative response (caught by this module's own tests) fooled.
        if not text.lower().startswith("logged in"):
            return ProbeResult(
                ok=False,
                health="setup",
                code="not_logged_in",
                detail="codex CLI is installed but not logged in. Run `codex login`.",
            )

        facts = [("cli", f"{CLI_NAME} · on PATH", "signal")]
        return ProbeResult(
            ok=True,
            health="live",
            detail=text or "Logged in.",
            facts=facts,
        )


def _events_from_jsonl_line(line: str, *, model: str = "") -> list[dict]:
    """Map one ``codex exec --json`` line to zero or more contract events.

    Known ``item.type`` values from codex-cli 0.154.0; anything else is ignored.
    """
    stripped = line.strip()
    if not stripped:
        return []
    try:
        payload = json.loads(stripped)
    except json.JSONDecodeError:
        return []
    if not isinstance(payload, dict):
        return []
    kind = payload.get("type")
    if kind == "turn.completed":
        parts = reported_usage(payload.get("usage"))
        # Codex names no model in its JSONL; the requested one is the effective one (#418).
        # When the CLI split input/output, those travel on the usage event too (#300).
        if not parts:
            return []
        return [{"kind": "usage", "model": model or "", **parts}]
    if kind in ("turn.failed", "error"):
        # Live stream still finishes via returncode / CliRunResult; ignore here.
        return []
    if kind != "item.completed":
        return []
    item = payload.get("item")
    if not isinstance(item, dict):
        return []
    item_type = item.get("type")
    call_id = item.get("id") if isinstance(item.get("id"), str) and item.get("id") else "codex-item"
    if item_type == "agent_message":
        text = _redact_text(item.get("text"))
        return [{"kind": "text", "text": text}] if text else []
    if item_type == "reasoning":
        text = _redact_text(item.get("text"))
        return [{"kind": "reason", "text": text}] if text else []
    if item_type == "command_execution":
        command = _redact_text(item.get("command")) or ""
        output = _redact_text(item.get("aggregated_output"))
        exit_code = item.get("exit_code")
        code = exit_code if isinstance(exit_code, int) and not isinstance(exit_code, bool) else 1
        result_text = f"{output}\nexit_code={code}".strip() if output else f"exit_code={code}"
        return [
            {"kind": "tool_call", "call_id": call_id, "name": "command_execution", "args": command},
            {
                "kind": "tool_result",
                "call_id": call_id,
                "ok": code == 0,
                "result": result_text,
                "duration_ms": 0,
            },
        ]
    if item_type == "file_change":
        changes = item.get("changes") if isinstance(item.get("changes"), list) else []
        paths: list[str] = []
        for change in changes:
            if isinstance(change, dict) and isinstance(change.get("path"), str):
                paths.append(_redact_text(change["path"]) or change["path"])
        args = ", ".join(p for p in paths if p) or CODEX_FILE_CHANGE_TOOL
        return [
            {
                "kind": "tool_call",
                "call_id": call_id,
                "name": CODEX_FILE_CHANGE_TOOL,
                "args": args,
            },
            {
                "kind": "tool_result",
                "call_id": call_id,
                "ok": True,
                "result": args,
                "duration_ms": 0,
            },
        ]
    return []


def _parse_jsonl(stdout: str, *, model: str) -> AdapterResult:
    """Extract the agent's final message(s) from `codex exec --json`'s
    per-line event stream. No recognised `agent_message` — silence, an
    unexpected event shape, or a run that errored without a nonzero exit —
    fails loud rather than returning empty content as if that were a real
    (if unhelpful) answer."""
    texts: list[str] = []
    usage_payload: object = None
    saw_turn_completed = False

    for line in stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue  # a stray non-JSON line (banner/log) — ignore, don't fail the whole parse on it

        kind = event.get("type")
        if kind == "item.completed":
            item = event.get("item") or {}
            if item.get("type") == "agent_message":
                text = item.get("text")
                if isinstance(text, str) and text:
                    texts.append(text)
        elif kind == "turn.completed":
            saw_turn_completed = True
            usage_payload = event.get("usage")
        elif kind in ("turn.failed", "error"):
            detail = event.get("error") or event.get("message") or "codex CLI reported an error"
            reported = str(detail)
            return failure_result(returncode=1, text=reported)

    if texts:
        result = AdapterResult(content="\n".join(texts), model=model or "")
        apply_reported_usage(result, usage_payload)
        return result
    if saw_turn_completed:
        # The turn finished with no error event and no agent_message — an
        # empty real answer is possible but indistinguishable here from a
        # shape this parser doesn't know yet. Fail loud either way rather
        # than silently returning "" as if that were content.
        return AdapterResult(content="", error=CLI_FAILURE_MESSAGES[CLI_ERROR], failure=CLI_ERROR)
    return AdapterResult(content="", error=CLI_FAILURE_MESSAGES[CLI_ERROR], failure=CLI_ERROR)


def _last_line(text: str) -> str:
    stripped = text.strip()
    return stripped.splitlines()[-1] if stripped else ""
