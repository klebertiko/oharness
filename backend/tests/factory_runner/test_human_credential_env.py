"""The human credential (ADR 0055) is delivered on stdin; nothing the sidecar spawns may inherit it."""
from __future__ import annotations

import io
import os
from types import SimpleNamespace

from adapters.cli_shared import scrub_env
from factory import auth
from factory.auth import HUMAN_ENV
from sandbox.exec import scrub_env as sandbox_scrub_env


def test_tool_and_cli_environments_never_carry_the_human_credential(monkeypatch):
    monkeypatch.setenv(HUMAN_ENV, 'human-secret')
    monkeypatch.setenv('OH_SIDECAR_TOKEN', 'sidecar-secret')
    for scrub in (scrub_env, sandbox_scrub_env):
        env = scrub({'EXTRA': '1'})
        assert 'human-secret' not in env.values()
        assert 'sidecar-secret' not in env.values()
        assert HUMAN_ENV not in {key.upper() for key in env}


def test_the_git_child_never_inherits_the_credentials(monkeypatch, tmp_path):
    """A canary in the environment must not reach the child process the sidecar starts on its own (git in the policy). The token file's ACL is set by an API call, with no child."""
    from sandbox import permission

    monkeypatch.setenv(HUMAN_ENV, 'canary-human')
    monkeypatch.setenv('OH_SIDECAR_TOKEN', 'canary-sidecar')
    seen = []

    def fake_run(*args, **kwargs):
        seen.append(kwargs.get('env'))
        return SimpleNamespace(returncode=0, stdout=b'', stderr=b'')

    monkeypatch.setattr(permission.subprocess, 'run', fake_run)
    monkeypatch.setattr(permission, '_GIT_EXE', 'git')
    permission._git_run(['--version'], str(tmp_path))
    assert len(seen) == 1 and seen[0] is not None, 'the git child must get an explicit environment'
    for env in seen:
        assert 'canary-human' not in env.values() and 'canary-sidecar' not in env.values()


def test_the_credential_comes_by_stdin_and_never_sits_in_the_environment(monkeypatch):
    monkeypatch.setattr(auth, '_held', None)
    monkeypatch.setenv('OH_HUMAN_STDIN', '1')
    monkeypatch.delenv(HUMAN_ENV, raising=False)
    auth.load_human_credential(io.StringIO('from-stdin-secret\n'))
    assert HUMAN_ENV not in os.environ and 'OH_HUMAN_STDIN' not in os.environ
    ok = SimpleNamespace(headers={auth.HUMAN_HEADER: 'from-stdin-secret'})
    assert auth.credential_class(ok) == 'human'
    assert auth.credential_class(SimpleNamespace(headers={auth.HUMAN_HEADER: 'other'})) == 'agent'
    monkeypatch.setattr(auth, '_held', None)


def test_a_closed_or_empty_stdin_leaves_no_human_credential(monkeypatch):
    monkeypatch.setattr(auth, '_held', None)
    monkeypatch.setenv('OH_HUMAN_STDIN', '1')
    monkeypatch.delenv(HUMAN_ENV, raising=False)
    auth.load_human_credential(io.StringIO(''))
    assert auth.credential_class(SimpleNamespace(headers={auth.HUMAN_HEADER: ''})) == 'agent' and not auth.human_available()


def test_an_environment_token_is_scrubbed_and_never_accepted(monkeypatch):
    """Tauri delivers only via stdin; OH_HUMAN_TOKEN is scrubbed and ignored (#487)."""
    monkeypatch.setattr(auth, '_held', None)
    monkeypatch.delenv('OH_HUMAN_STDIN', raising=False)
    monkeypatch.setenv(HUMAN_ENV, 'env-secret')
    auth.load_human_credential()
    assert HUMAN_ENV not in os.environ
    assert auth._held is None
    assert auth.credential_class(SimpleNamespace(headers={auth.HUMAN_HEADER: 'env-secret'})) == 'agent'


def test_a_non_ascii_human_header_is_agent_not_a_500(monkeypatch):
    monkeypatch.setattr(auth, '_held', 'ascii-secret')
    req = SimpleNamespace(headers={auth.HUMAN_HEADER: 'não-ascii-café'})
    assert auth.credential_class(req) == 'agent'


def test_stdin_timeout_fails_closed(monkeypatch):
    """A hung stdin with OH_HUMAN_STDIN=1 must not leave a credential (#487)."""
    monkeypatch.setattr(auth, '_held', 'stale')
    monkeypatch.setenv('OH_HUMAN_STDIN', '1')
    monkeypatch.delenv(HUMAN_ENV, raising=False)
    monkeypatch.setattr(auth, 'STDIN_TIMEOUT_S', 0.05)

    class HangForever:
        def readline(self):
            import time
            time.sleep(10)
            return 'late\n'

    # Injected streams skip the thread timeout path; force the sys.stdin path.
    monkeypatch.setattr(auth.sys, 'stdin', HangForever())
    auth.load_human_credential(stream=None)
    assert auth._held is None and not auth.human_available()
