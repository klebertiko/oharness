"""GET /providers/diagnostics — a doctor-style report per connection (R-PRV-07).

Carries no secret: no key from the vault, no account e-mail the CLI probe printed,
no local user name in a CLI path, no userinfo/query in an endpoint.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from adapters.cli_shared import CliRunResult
from main import app
from secret_store.memory import MemorySecrets

KEY = "sk-" + "canary" + "-9f3a"  # built at run time: not a key-shaped literal
USER = "canaryuser77"
EMAIL = "canary-person@example.test"
MODULES = ("adapters.cli_claude", "adapters.cli_codex", "adapters.cli_cursor")
CLAUDE_OK = json.dumps({"loggedIn": True, "email": EMAIL})


@pytest.fixture(autouse=True)
def _host(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    # Path.home is faked below, so the default data dir would be unwritable; pin it to tmp.
    monkeypatch.setenv("OH_DATA_DIR", str(tmp_path / "data"))
    for module in MODULES:
        monkeypatch.setattr(f"{module}.find_cli", lambda name: f"/home/{USER}/bin/{name}")
    monkeypatch.setattr("adapters.cli_cursor.is_windows", lambda: False)
    monkeypatch.setattr("adapters.cli_codex.is_windows", lambda: True)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: Path(f"/home/{USER}")))


@pytest.fixture()
def client():
    from providers.diagnostics import clear_diagnostics_cache

    clear_diagnostics_cache()  # each test probes its own runner; never a report left by another test
    with TestClient(app) as c:
        store = MemorySecrets()
        store.put("oharness/openrouter", KEY)
        app.state.secrets_store = store
        app.state.provider_connections = {
            "openrouter": {"id": "openrouter", "provider": "openrouter", "label": "OpenRouter", "residence": "cloud",
                           "enabled": True, "secretRef": "oharness/openrouter", "defaultModel": "m",
                           "endpoint": f"https://u:{KEY}@openrouter.ai/api/v1?token={KEY}#frag"},
            "anthropic": {"id": "anthropic", "provider": "anthropic", "label": "Claude", "residence": "cloud",
                          "enabled": True, "secretRef": None, "defaultModel": "", "endpoint": ""},
            "ollama": {"id": "ollama", "provider": "ollama", "label": "Ollama", "residence": "local",
                       "enabled": True, "secretRef": None, "defaultModel": "", "endpoint": "http://localhost:11434"},
        }
        yield c
    app.state.cli_runner = None
    clear_diagnostics_cache()


def _runner(logged_in: bool):
    async def run(argv, *, cwd, env, timeout, stdin=None):
        if argv[1] == "--version":
            return CliRunResult(returncode=0, stdout=f"2.1.4 (Claude Code) {EMAIL}\n", stderr="")
        if logged_in:
            return CliRunResult(returncode=0, stdout=CLAUDE_OK, stderr="")
        return CliRunResult(returncode=0, stdout=json.dumps({"loggedIn": False, "email": EMAIL}), stderr=f"Not logged in {EMAIL}")

    return run


def test_report_shape_and_no_canary_anywhere(client: TestClient) -> None:
    app.state.cli_runner = _runner(True)
    r = client.get("/providers/diagnostics")
    assert r.status_code == 200
    for canary in (KEY, USER, EMAIL, "oharness/openrouter"):
        assert canary not in r.text, canary
    body = r.json()
    assert set(body["app"]) == {"version", "os"} and body["app"]["version"]
    rows = {c["id"]: c for c in body["connections"]}
    assert rows["openrouter"]["credentialKind"] == "api-key"
    assert rows["openrouter"]["credentialOrigin"] == "vault"
    assert rows["openrouter"]["endpoint"] == "https://openrouter.ai/api/v1"
    assert rows["openrouter"]["state"] == "configured" and rows["openrouter"]["failureClass"] is None
    assert rows["openrouter"]["cli"] is None
    cli = rows["anthropic"]
    assert cli["credentialKind"] == "cli" and cli["credentialOrigin"] == "cli"
    assert cli["state"] == "ready" and cli["failureClass"] is None
    assert cli["cli"]["version"] is None  # the probe printed an e-mail on the version line: clamped away, not echoed
    assert cli["cli"]["path"].startswith("~/") and USER not in cli["cli"]["path"]
    assert rows["ollama"]["credentialKind"] == "none" and rows["ollama"]["credentialOrigin"] == "none"


def test_signed_out_cli_gets_a_failure_class_without_the_probe_text(client: TestClient) -> None:
    app.state.cli_runner = _runner(False)
    r = client.get("/providers/diagnostics")
    assert EMAIL not in r.text
    row = {c["id"]: c for c in r.json()["connections"]}["anthropic"]
    assert row["state"] == "not-logged-in" and row["failureClass"] == "cli-signin"


def test_api_key_connection_without_a_credential_is_flagged(client: TestClient) -> None:
    app.state.cli_runner = _runner(True)
    app.state.provider_connections["openrouter"]["secretRef"] = None
    r = client.get("/providers/diagnostics")
    row = {c["id"]: c for c in r.json()["connections"]}["openrouter"]
    assert row["state"] == "no-credential" and row["failureClass"] == "credential-missing"
    assert row["credentialOrigin"] == "none"


def test_mask_home_handles_windows_paths(monkeypatch: pytest.MonkeyPatch) -> None:
    from providers.diagnostics import mask_home

    monkeypatch.setattr(Path, "home", classmethod(lambda cls: Path("C:/Users/" + USER)))
    assert mask_home(rf"C:\Users\{USER}\AppData\claude.exe") == "~/AppData/claude.exe"
    assert mask_home("/usr/local/bin/claude") == "/usr/local/bin/claude"


def test_endpoint_keeps_ipv6_brackets_and_drops_non_http_schemes(client: TestClient) -> None:
    app.state.cli_runner = _runner(True)
    conns = app.state.provider_connections
    conns["ollama"]["endpoint"] = "http://[::1]:8000/v1"
    conns["openrouter"]["endpoint"] = f"ftp://u:{KEY}@openrouter.ai/api/v1"
    r = client.get("/providers/diagnostics")
    rows = {c["id"]: c for c in r.json()["connections"]}
    assert rows["ollama"]["endpoint"] == "http://[::1]:8000/v1"
    assert rows["openrouter"]["endpoint"] == ""
    assert KEY not in r.text


def test_mask_home_masks_other_profiles_outside_the_home() -> None:
    from providers.diagnostics import mask_home

    assert "otheruser" not in mask_home(r"D:\Users\otheruser\bin\claude.exe")
    assert "otheruser" not in mask_home("/home/otheruser/bin/claude")
    assert mask_home("/home/otheruser/bin/claude").endswith("/bin/claude")


@pytest.mark.parametrize("raw", [
    r"\wsl$\Ubuntu\home\bobuser\x",
    r"\wsl.localhost\Ubuntu\home\bobuser\x",
    "/mnt/c/Users/bobuser/bin/claude",
    "/c/Users/bobuser/bin/claude",
    r"\?\C:\Users\bobuser\bin\claude.exe",
    "/root/bin/claude",
    "C:/Users//bobuser/bin/claude",
    "/home//bobuser/bin/claude",
    r"C:\Documents and Settings\bobuser\bin\claude",
])
def test_mask_home_masks_the_user_in_any_path_flavour(raw: str) -> None:
    from providers.diagnostics import mask_home

    out = mask_home(raw)
    assert "bobuser" not in out
    if raw.replace("\\", "/").startswith("/root"):
        assert out.startswith("/<user>/")
        assert "/root/" not in out


def test_mask_home_masks_bare_root_home() -> None:
    from providers.display import mask_home

    assert mask_home("/root") == "/<user>"
    assert mask_home("/root/") == "/<user>/"


def test_mask_home_does_not_mask_a_mid_path_root_segment() -> None:
    from providers.diagnostics import mask_home

    assert mask_home("/opt/root/bin/claude") == "/opt/root/bin/claude"


def test_safe_endpoint_caps_the_path_and_rejects_unprintable_characters() -> None:
    from providers.display import safe_endpoint

    assert safe_endpoint("https://h.example/" + "a" * 500) == ""
    assert safe_endpoint("https://h.example/a\x00b") == ""
    assert safe_endpoint("https://h.example/v1") == "https://h.example/v1"
    assert safe_endpoint("https://h\x00ost.example/v1") == ""
    assert safe_endpoint("https://" + ("a" * 300) + ".example/v1") == ""
    secret = "sk-" + "aBcDeFgHiJkLmNoPqRsTuVwXyZ12"
    assert safe_endpoint(f"https://h.example/{secret}/v1") == "https://h.example/<redacted>/v1"


def test_diagnostics_without_token_is_401() -> None:
    import httpx
    from starlette.testclient import TestClient

    c = TestClient(app)
    c.request = httpx.Client.request.__get__(c, TestClient)
    assert c.get("/providers/diagnostics").status_code == 401


def test_diagnostics_cache_avoids_a_second_probe_burst(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    from providers import diagnostics as diag

    calls = {"n": 0}

    async def counting_runner(argv, *, cwd, env, timeout, stdin=None):
        calls["n"] += 1
        if argv[1] == "--version":
            return CliRunResult(returncode=0, stdout="2.1.4\n", stderr="")
        return CliRunResult(returncode=0, stdout=CLAUDE_OK, stderr="")

    diag.clear_diagnostics_cache()
    app.state.cli_runner = counting_runner
    assert client.get("/providers/diagnostics").status_code == 200
    first = calls["n"]
    assert first > 0
    assert client.get("/providers/diagnostics").status_code == 200
    assert calls["n"] == first  # served from the short cache
    diag.clear_diagnostics_cache()
