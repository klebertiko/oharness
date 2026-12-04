<p align="center">
  <img src="website/assets/mark.svg" width="128" alt="OHarness mark" />
</p>

<h1 align="center">OHarness</h1>

<p align="center">
  <strong>Agent + Harness Design Studio</strong> for your desktop.<br />
  Design the crew. Wire the gates. Run against <em>your</em> providers.
</p>

<p align="center">
  <a href="https://klebertiko.github.io/OHarness/">Product site (pt-BR)</a>
  ·
  <a href="https://klebertiko.github.io/OHarness/en/">English</a>
  ·
  <a href="docs/USAGE.md">Usage guide</a>
  ·
  <a href="docs/harness-spec/README.md">OHM format</a>
  ·
  <a href="docs/ci-security.md">CI &amp; security</a>
  ·
  <a href="SECURITY.md">Vulnerability reporting</a>
</p>

<p align="center">
  <img alt="Status" src="https://img.shields.io/badge/status-public%20preview-3AB3AD?style=flat-square" />
  <img alt="Platform" src="https://img.shields.io/badge/desktop-Windows%20%C2%B7%20Linux%20%C2%B7%20macOS%20(Tauri%20v2)-161412?style=flat-square" />
  <img alt="OHM" src="https://img.shields.io/badge/bundle-.ohm%20(YAML%201.2)-D9A441?style=flat-square" />
  <img alt="Node" src="https://img.shields.io/badge/node-22-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="Python" src="https://img.shields.io/badge/python-3.12-3776AB?style=flat-square&logo=python&logoColor=white" />
</p>

---

## What this is

OHarness is a **desktop application** (Tauri v2 + FastAPI sidecar) where you author and run **agent harnesses** — composed systems of Agents, Gates, HITL checkpoints, Skills, and Signals — against the providers you connect: Anthropic and OpenAI through their local CLIs, OpenRouter with an API key, Ollama (local or cloud), and Cursor for delegated agent tasks. See [Providers](#providers).

The portable format is the **OHarness Model (OHM)**: a `.ohm` bundle, authored in YAML 1.2 ([ADR 0003](docs/adr/0003-ohm-yaml.md)). Three harnesses ship bundled so you can open the app and see a full crew immediately. Each opens as an editable copy:

| Harness | Id | Source |
| --- | --- | --- |
| **Agile Harness** (the default) | `oharness.default.agile` | Compiled from the `engineering/harness` skill in `skills-framework` |
| **DeepSeek Harness** | `oharness.example.deepseek-harness` | [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness), desktop release `dsh-v0.2.1-alpha.2` |
| **Matt Pocock skills** | `oharness.example.mattpocock-skills` | [mattpocock/skills](https://github.com/mattpocock/skills) |

The last two model published projects and cite their sources in their descriptions; they set no provider and ship no secrets. Every user authors and shares their own harnesses — the bundled ones are starting points, not the product.

Nilo is the front door — a small presence who greets you and answers what she can. When a request needs the crew, she starts the loaded harness. She is not a role in the crew.

---

## Product surfaces

<p align="center">
  <img src="website/assets/studio.webp" width="720" alt="Studio — harness canvas" />
</p>

<p align="center"><em>Studio</em> — author the graph, validate the bundle, inspect gates.</p>

<p align="center">
  <img src="website/assets/chats.webp" width="720" alt="Chats — Nilo and the crew" />
</p>

<p align="center"><em>Chats</em> — talk to Nilo; escalate into the harness when the work needs a crew.</p>

The app has four destinations, reachable with `Alt+1` to `Alt+4`.

| Surface | Intent |
| --- | --- |
| **Chats** (`Alt+1`) | Direct runs and harness-bound conversations. Chat tools (`/exec`, `/read`, `/ls`) run through the sidecar. Each chat has a permission mode (Plan, Read-only, Ask, Auto, Workspace write, Full): in Ask, `/exec` waits for your approval; Auto runs only an explicit allowlist without asking; Plan refuses every command and ends each turn in a plan you approve before anything runs; Read-only refuses any command that could write, with the reason shown; Workspace write asks before a path outside the workspace; Full is a confirmed choice. There is no bypass mode. Run history is saved and survives a restart ([`docs/product/durable-run-history.md`](docs/product/durable-run-history.md)). Composer chips pick the provider for the chat and the workspace folder it works in (no folder runs in a scratch directory). The assistant's replies render a safe markdown subset (paragraphs, lists, code, emphasis, `http(s)` links); HTML is never interpreted and images are never loaded ([ADR 0069](docs/adr/0069-assistant-markdown.md)). |
| **Studio** (`Alt+2`) | Visual harness authoring, validation, mock/live modes. Describe a flow to Nilo or open a bundled harness. |
| **Providers** (`Alt+3`) | The roster of connections — cloud, local, CLI. See [Providers](#providers). |
| **Forja** (`Alt+4`) | The local software factory: work items, an inbox, definition setup and metrics. It never merges on its own. See [`docs/forja/control-room.md`](docs/forja/control-room.md). |

**Removed:** Automate and Pull requests no longer exist. The `/automations` and `/repos` routes are gone (breaking change, #31).

### Studio files

Starting points on the Studio overview are "Agent + review" and the bundled harnesses above, each with an "Open harness: …" button. The editor bar shows the harness name, where it came from (Bundled harness, Draft or Saved harness) and whether it has unsaved changes.

| Action | What it does |
| --- | --- |
| New, Open bundled harness, Import, Export | Start a blank harness, open a bundled harness as an editable copy (the bundled one is never changed), import or export a `.ohm`. In the desktop app, Export opens the native Save dialog. |
| Save / Save as… | Save writes a harness you already own. On an unedited bundled harness it creates an editable copy. Save as always creates a new harness and opens the copy. |
| Discard / Delete | Discard drops a draft, or returns a saved harness to its last saved version. Delete removes a draft or a saved harness. Both ask for confirmation. |
| Use in chat | Makes the open harness the one the chat runs. |

### Nilo in Studio

In Studio, **Ask Nilo** (or `Mod+I`) opens a side panel where you describe a flow in plain language and Nilo, the OHarness assistant, proposes graph edits: nodes added, wired and configured. The proposal appears as a list of changes you **Keep** or **Undo**; applying it is one undoable step, and every change is validated against the graph rules before it reaches the canvas. With a connected provider the request goes to that model (one repair attempt on an invalid reply). With none, a deterministic offline planner answers instead, and the result is tagged *Offline draft*. In the Inspector, **Assist** drafts, improves or reviews the free-text fields of agents, skills and gates, also offline when no provider is ready. Secrets, endpoints, commands and provider ids are never sent. The transcript is session-only and replies are not streamed.

---

## Providers

Five vendors. Anthropic and OpenAI connect through the CLI you are already signed in to, so OHarness stores no key for them.

| Vendor | Connects through | Notes |
| --- | --- | --- |
| **Anthropic** | Local `claude` CLI (`claude login`) | Runs on your Claude subscription. Tool execution is disabled; it answers chat only. |
| **OpenAI** | Local `codex` CLI (`codex login`) | Runs on your ChatGPT subscription. Shell commands go through a read-only sandbox. |
| **OpenRouter** | API key (`sk-or-…`) | You pick a route, an ordered model preference, not a single model. |
| **Ollama** | Local daemon, default `http://127.0.0.1:11434/v1`, no key | Ollama Cloud is a separate connection. |
| **Cursor** | Local `cursor-agent` CLI (`cursor-agent login`) | Agent-only: chat and Agent nodes cannot use it yet — pick another provider for those. On Windows it runs inside WSL2 (distro `Ubuntu-24.04` by default, override with `OHARNESS_CURSOR_WSL_DISTRO`); the native Windows `cursor-agent` stays blocked. |

**Connections you create.** Besides the five vendors, you can add your own connection of two kinds: **OpenAI-compatible** (any server with the OpenAI chat-completions API, such as vLLM, LM Studio or a company gateway) and **Anthropic gateway** (a server with Anthropic's Messages API). For now you create one through the sidecar API; it then shows in Providers like any other connection, where you paste its key:

```bash
curl -X POST http://127.0.0.1:8000/providers/connections -H "Content-Type: application/json"   -d '{"id":"my-vllm","provider":"openai-compatible","label":"My vLLM","endpoint":"https://llm.example.com/v1","defaultModel":"qwen3.5-32b"}'
```

- The **id** is a lowercase slug you choose. It cannot reuse a vendor's id (`anthropic`, `openai`, `openrouter`, `ollama`, `cursor`, …).
- The **endpoint** is a plain `http://` or `https://` base URL with a host. It is refused if it carries a user or password, a query string (`?…`) or a fragment (`#…`): the key never goes in the URL. For an Anthropic gateway, give the base without `/v1`; OHarness calls `{base}/v1/messages`.
- The **key** is stored only in the sidecar's secrets store (`OH_SECRETS`) and is sent only to that endpoint's host. To point a connection with a saved key at another host, remove the key first.
- The **model** is up to 200 characters, with no spaces or control characters. It is required: without one, a run stops with an error. The **name** is up to 80 characters.
- These connections are metered by the server you chose; OHarness does not know its prices. Anthropic and OpenAI themselves still run only through their CLIs.

- **Subscription use.** A connection with `credential.kind=cli` (Anthropic, OpenAI and Cursor through their CLIs) runs on your own subscription. The budget and the usage ledger do not turn that into dollars: such a run is recorded with its tokens and an unknown cost (never `$0.00` and never an API list price), is not refused for lacking a price, and is shown apart from the metered spend. When a CLI does not report its tokens, the ledger estimates them from the text length and marks the row as estimated; the model recorded is the one the CLI reports, when it reports one. A run that fails because the CLI is signed out or missing moves the connection out of *Verified* to the matching setup step ("Sign-in needed" or "Not installed"), and a later successful run or probe brings it back. Providers also shows which subscription CLIs are installed and signed in (`GET /providers/clis`, which only runs `--version` and the CLI's own status command; no prompt is sent).
- **Ollama Cloud.** Its key is sent on the probe and on the run, and its endpoint is the `/v1` one. It counts as a subscription in the catalog and so also stays outside the dollar total.
- **Chat picker.** Lists "Auto" (the first eligible connection, cloud before on-device) and, grouped by connection, the models of the connections that can answer now, with a search. `Enter` saves the model as the connection's default; `Shift+Enter` (or "This chat only") applies it to the open chat alone. Connections one step from working sit in a **Needs action** group, each with the one step that fixes it, in the same words as Providers. Setup stays on the Providers screen.
- **Per-node pins and failover.** A node can pin an ordered list of connections. If one rejects the call, the next is tried, and the attempts show in the run transcript. A node with no pin uses the chat's choice. If neither resolves, the run stops at that node with an error; it never swaps providers silently. Rule: [`docs/product/provider-harness-rule.md`](docs/product/provider-harness-rule.md).
- **Secrets** are written by the sidecar's secrets store (`OH_SECRETS`, below), never by the Tauri shell.
- **Experimental: Laya.** A local classifier ([ADR 0005](docs/adr/0005-laya-decision-node.md), [ADR 0006](docs/adr/0006-laya-front-door-cascade.md)). It needs a separate Laya process on loopback (`LAYA_LOOPBACK_PORT`, default 8761). With it running, a chat message goes to Laya first to decide between a direct answer and starting the harness; below 0.80 confidence, or when Laya is unavailable, the model-based triage decides as before. The decision is recorded as a `route_decision` event. A Laya `decision` node in a graph is advisory evidence only; no gate, edge or HITL step reads it.
- **Flow (off by default).** A switch in the run settings (and `GET/PUT /flow/config` with `enabled` + `epoch`, or `"flow": true` on one run) makes a harness run record a `flow_advice` event at each step: an action and a reason from plain rules over structured facts (operator stop, a step marked `unsafe`, the node's `goal`, a repeated last result). It is evidence only: gates and the final status are the same on or off ([ADR 0065](docs/adr/0065-flow-advice.md)). The same config is the global FlowGovernor state ([ADR 0066](docs/adr/0066-flow-global.md)).
- **Flow A/B measurement (off by default, local only).** Started from the palette, it records observable signals only (time on a destination, switches, interruptions, time to act on a waiting Gate) as JSONL under the app data directory (`flow_ab/`); no conversation text is stored and nothing leaves the device. The palette can end the session and erase the files. See [docs/USAGE.md](docs/USAGE.md).

---

### Command line

The `oharness` CLI shares the app's data directory, so it sees the same connections. None of these commands sends a prompt or prints a secret; `--json` follows [`providers-cli.schema.json`](backend/oharness/schema/providers-cli.schema.json).

```bash
cd backend
python -m oharness providers list [--json]        # stored connections, never their secrets
python -m oharness providers test <id> [--json]   # run one probe; exit 1 unless it is live
python -m oharness providers doctor [--json]      # secret-free diagnostics (same as GET /providers/diagnostics)
python -m oharness providers dump-config [--json] # each effective field and where it came from: default, app or env
python -m oharness doctor [--json]                # version, data directory, database, secrets store, sandbox, connections
```

`doctor` only looks: it creates no directory, database or token, tests no provider and does not load the app. The sidecar check is always `skipped`, because the CLI does not know a running sidecar's port or token. See [`doctor-global.md`](docs/product/doctor-global.md), [`providers-diagnostics.md`](docs/product/providers-diagnostics.md) and [`providers-dump-config.md`](docs/product/providers-dump-config.md).

---

## Architecture

```mermaid
flowchart LR
  subgraph Desktop["Desktop"]
    UI["Next.js UI<br/>(static export)"]
    Shell["Tauri v2 shell"]
    UI --- Shell
  end

  subgraph Sidecar["Loopback only"]
    API["FastAPI sidecar<br/>oharness · adapters · secrets"]
  end

  Shell -->|"spawn + health"| API
  UI -->|"HTTP / SSE"| API
  API --> Providers["Your providers"]
  API --> OHM[".ohm bundles"]
  API --> Secrets["OH_SECRETS<br/>memory · file · keychain"]
```

- **Shell** owns the window, WebView, and sidecar lifecycle (port on `127.0.0.1`, process tied to the app).
- **Sidecar** owns execution, OHM validate/run, provider adapters, and credential storage.
- **Credentials never leave your machine** through OHarness cloud — there is none for inference.

Packaging decision: [`docs/adr/0001-desktop-packaging.md`](docs/adr/0001-desktop-packaging.md).

---

## Install

Download from the [release page](https://github.com/klebertiko/OHarness/releases/tag/v0.0.1-alpha) (pre-release; a maintainer publishes it after review). Asset names are stable and carry no version:

| OS | Asset |
| --- | --- |
| Windows (x64) | `OHarness-windows-x64-setup.exe` |
| Linux (x86_64) | `OHarness-linux-x86_64.AppImage` or `OHarness-linux-amd64.deb` |
| macOS | `OHarness-macos-arm64.dmg` (Apple silicon) or `OHarness-macos-x64.dmg` (Intel) |

Check the download against `SHA256SUMS` ([verification](#ci-security-and-releases)). See the signing note under CI and releases. After installing, connect a provider on the **Providers** screen.

---

## Quick start

### Prerequisites

| Tool | Notes |
| --- | --- |
| **Rust** (`rustup`) + MSVC Build Tools | Tauri / WebView2 linkage |
| **WebView2** | Usually present on Windows 10/11 |
| **Node.js 22** | See [`.nvmrc`](.nvmrc) |
| **Python 3.12+** | Sidecar |

### Development loop (no installer)

```bash
# Terminal A — sidecar
cd backend
python -m pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000

# Terminal B — UI
cd frontend
npm ci
npm run dev
```

Desktop shell (Tauri) on top of that loop. The shell launches a PyInstaller-built sidecar, so build it first. It lands in `src-tauri/binaries/` with the target-triple suffix Tauri expects:

```bash
npm ci
node scripts/build-sidecar.mjs   # needs backend/.venv or a system python
npm run tauri:dev                # devUrl is http://127.0.0.1:3000 (Terminal B)
```

The UI finds the sidecar at `NEXT_PUBLIC_API_URL` or `OHARNESS_BACKEND_URL` (the pre-rebrand `OPENHARNESS_BACKEND_URL` still works); the default is `http://127.0.0.1:8000`.

### Tests and checks

These are what CI runs ([`ci.yml`](.github/workflows/ci.yml)):

```bash
cd frontend && npm run lint && npm run typecheck && npm test   # Biome, tsc, Vitest
cd backend && python -m pip install -r requirements-test.txt && python -m pytest -q
cargo fmt --all -- --check && cargo clippy --locked --all-targets --all-features -- -D warnings && cargo test --locked --all-features   # run in src-tauri
cd frontend && npm run test:e2e                                  # Playwright, needs a build
```

### Windows installer

```bash
npm ci
node scripts/build-sidecar.mjs
npm run tauri:build
```

Artifact:

```text
src-tauri/target/release/bundle/nsis/OHarness_*_x64-setup.exe
```

Install the current-user copy and smoke-test it in one step:

```powershell
powershell -File scripts/install-desktop.ps1
```

The script silently installs to `%LOCALAPPDATA%\Programs\OHarness`, refreshes the Windows icon cache, then runs the smoke test against the installed app. The smoke test fails if no sidecar listens on loopback, `/health` is not `ok`, the WebView does not render, the main window does not close, a sidecar process remains after quit, or the app writes `harness.db` or `secrets` into its install directory.

The app is single-instance. The smoke test refuses to run while another OHarness process is open and names the executable to close.

Smoke test on its own:

```powershell
npm run desktop:smoke
# or
powershell -File scripts/smoke-desktop.ps1 -AppPath <path-to-exe>
```

### Secrets backend

| `OH_SECRETS` | Store |
| --- | --- |
| `memory` | Process lifetime (tests / explicit dev) |
| `file` | Default when packaged — Fernet files under `<data dir>/secrets` (`OH_SECRETS_DIR` overrides; unpackaged default `~/.oharness/secrets`, falling back to a pre-rebrand `~/.openharness/secrets` if only that exists) |
| `keychain` | OS keychain (`pip install keyring`) |

With `file`, each value is encrypted with a per-install random secret. That secret is kept in the OS keychain when the optional `keyring` package has a working backend, and otherwise in a file only the current user can read, inside the store directory. Without a keychain, any process running as that user can read the key and the ciphertext; `keychain` stores the credentials themselves in the OS keychain. The directory is created mode `0700` and each file mode `0600` (on Windows, an ACL limited to the current user) before a secret is written. Files from older builds, whose key was only the store path, are re-encrypted in place the next time the store opens.

### Data directory

The installed app and the `oharness` CLI use the same data directory for **the connections database (`harness.db`), the secrets store (`secrets/`), the Forja intake database (`factory_intake.db`), the sidecar token (`sidecar.token`), workspaces (`workspaces/`), and the CLI working directory (`cli-runs/`)** (ADR 0073): `OH_DATA_DIR` when set (it must be an absolute path), otherwise the app's own folder, named after its bundle identifier `dev.oharness.app` — `%LOCALAPPDATA%\dev.oharness.app` on Windows, `~/Library/Application Support/dev.oharness.app` on macOS, `$XDG_DATA_HOME` or `~/.local/share/dev.oharness.app` on Linux. `backend/data_dir.py` resolves it for both, and a test pins it to the identifier in `src-tauri/tauri.conf.json`. A folder it creates is private to you (mode `0700`, or a Windows ACL for your account only); the default folder is never followed through a link. `OH_WORKSPACES_HOME` still overrides only the workspaces folder. When a previous location still has data and the new path does not, the module copies once (never deletes the old copy); the sidecar token is the exception — a new token is minted under the unified directory and the old file is left alone. Project-local Forja trees (`.oharness/forja` inside a registered project) stay in the project.

---

## Plugins (experimental)

Two different things share the word "plugin" ([ADR 0068](docs/adr/0068-plugin-kinds-and-ohm-package.md)). A **Plugin** is a harness package (agents, skills, scripts, hooks, commands, MCP, instructions); the backend can project a harness bundle onto a Claude Code plugin root (`backend/oharness/claude_plugin_export.py`), with no screen or command for it yet. A **Cordis Plugin** is code that extends a Node host; that host lives in [`cordis-host/`](cordis-host) ([ADR 0071](docs/adr/0071-cordis-plugin-host.md)).

What the host does today:

- Listens only on `127.0.0.1`, on an ephemeral port, with a bearer token that stays with the UI and the sidecar, never the agent.
- Installs a package only after you confirm a digest bound to its name, version, files, runtime, capabilities and lifecycle scripts. Install scripts (`preinstall`, `install`, `postinstall`, `prepare`) never run. The package must sit inside a plugins folder the app controls (`OH_CORDIS_PLUGINS_DIR` or `~/.oharness/plugins`), and the host runs a private copy of the bytes it hashed.
- Runs each plugin in its own Node process under the Node Permission Model (`--permission`): without a declared capability it cannot write files, spawn processes or read the host's environment, and its heap is capped at 512 MiB. `files`, `processes` and `credentials` each lift one of those limits; `in-process` has no boundary and requires all four capabilities declared.

What it does **not** do, as the ADR states: **plugin network access is not limited** (Node 22 and 24 have no network permission, so `network` is a declaration and the warning says so; a plugin can still reach the internet and the machine's loopback services); there is no per-plugin CPU limit; `files` is the user's full disk reach, which includes the host's own code; and `emit` events reach every isolated plugin. The app does not start this host yet (packaging into the installer is an open decision), and there is no Cordis Plugins screen. The CI runs the `cordis host` job on Linux only: a few Windows-specific cases (letter-case import refusal, `process._debugProcess` by remote thread, the environment Node completes for the child) run only on a developer's Windows machine.

---

## OHarness Model (`.ohm`)

Portable harness bundles: graph, roles, gates, embedded skills/agents/hooks.

| Doc | Purpose |
| --- | --- |
| [`docs/harness-spec/HELLO.md`](docs/harness-spec/HELLO.md) | Minimal valid shape |
| [`docs/harness-spec/README.md`](docs/harness-spec/README.md) | Public entry + schema links |
| [`backend/oharness/fixtures/default-agile.ohm`](backend/oharness/fixtures/default-agile.ohm) | Agile Harness, the product default |
| [`backend/oharness/fixtures/`](backend/oharness/fixtures) | Also `deepseek-harness.ohm` and `mattpocock-skills.ohm` |
| [`docs/adr/0003-ohm-yaml.md`](docs/adr/0003-ohm-yaml.md) | YAML 1.2 authoring profile |

```bash
cd backend
python -m oharness validate oharness/fixtures/default-agile.ohm
python -m oharness run oharness/fixtures/default-agile.ohm --json   # eventos em JSON (schema: oharness/schema/run-event.schema.json); este harness tem um HITL, então a run para ali e sai com 1
python -m oharness run my-harness.ohm --mode live --json   # Providers reais (OH_SECRETS=file|keychain); --workspace <projeto> --worktree para rodar numa cópia isolada
```

Default harness id: `oharness.default.agile`. The sidecar lists the bundled harnesses at `GET /bundles/examples` and returns one at `GET /bundles/examples/{id}`.

**YAML status.** The bundled `.ohm` files, the backend codec and the CLI use YAML 1.2. The Studio's Import and Export still read and write JSON text inside the `.ohm` file; the desktop side of the YAML migration is not finished (see [`docs/product/ohm-yaml-migration.md`](docs/product/ohm-yaml-migration.md)).

---

## Repository layout

```text
OHarness/
├── frontend/          Next.js App Router UI (static export for Tauri)
├── backend/           FastAPI sidecar · oharness codec · adapters · sandbox
├── src-tauri/         Tauri v2 shell · NSIS bundle · embedded default .ohm
├── website/           Product site (pt-BR + en) — no backend coupling
├── docs/              ADRs, harness-spec, CI/security policy, design system (tokens, components, reference)
├── scripts/           Sidecar build, desktop smoke, advisory Laya shadow
└── .github/           CI, security, SBOM, Scorecard, release, Laya shadow
```

---

## CI, security, and releases

Quality and security are **independent** required checks. Probabilistic classifiers (including optional Laya shadow triage) are **advisory evidence only** — they never decide merge or ship.

| Check | Role |
| --- | --- |
| `Quality / required` | Frontend, backend, Rust, website, Compose |
| `Security scan / required` | Dependency review, CodeQL, OpenGrep, Trivy, Gitleaks, Zizmor |
| Merge queue | Both required workflows also trigger on `merge_group` |
| Scheduled | SBOM CycloneDX, OWASP Dependency-Check, Scorecards supply-chain security, Dependency audit |
| Tag `vX.Y.Z` | Version gate → build matrix (Windows, Linux, macOS arm64 + x64) → smoke → `SHA256SUMS` → SBOM + attestations → **draft** release |

Package installs in CI go through **Aikido Safe Chain** (checksum-pinned installer). External Actions are pinned to full commit SHAs.

Full policy and admin checklist: [`docs/ci-security.md`](docs/ci-security.md).

A tag builds on three operating systems and ends in a **draft** GitHub Release that a maintainer reviews and publishes. A tag with a pre-release suffix (e.g. `v0.0.1-alpha`) is marked pre-release, and GitHub never serves it from `releases/latest`, so link it by tag: `https://github.com/klebertiko/OHarness/releases/tag/v0.0.1-alpha`. Asset names are stable and carry no version: `OHarness-windows-x64-setup.exe`, `OHarness-linux-x86_64.AppImage`, `OHarness-linux-amd64.deb`, `OHarness-macos-arm64.dmg`, `OHarness-macos-x64.dmg`, plus `SHA256SUMS` and the SBOM `OHarness-sbom.cdx.json`.

Release verification (after a published tag, in the folder with the downloaded files):

```bash
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify OHarness-windows-x64-setup.exe --repo klebertiko/OHarness
```

GitHub attestations prove provenance; they do not replace Authenticode. EV / Azure Artifact Signing remains a hard requirement before treating builds as production distribution.

---

## Website

Static product pages — no agent execution, no telemetry, loopback-only local server:

```bash
cd website
npm ci
npm run dev          # http://127.0.0.1:4174
```

Published: [klebertiko.github.io/OHarness](https://klebertiko.github.io/OHarness/) (pt-BR) · [/en/](https://klebertiko.github.io/OHarness/en/).

---

## Domain vocabulary (short)

Use these names in issues, PRs, and docs — see [`CONTEXT.md`](CONTEXT.md) and the [glossary](docs/GLOSSARY.md):

| Term | Meaning |
| --- | --- |
| **OHM** | Portable harness document (`.ohm`) |
| **Harness** | Agents + Gates + HITL + Skills + Signals |
| **Gate** | Blocking checklist with PASS/FAIL routing |
| **HITL** | Human authority (merge, acceptance) — not an Agent |
| **Signal** | Typed exit state on an edge |
| **Provider** | Registered LLM backend with credentials |

---

## Contributing

1. Prefer small PRs against `main` with required checks green.
2. Do not weaken CI/Security gates to force a green run — fix the finding.
3. Desktop changes should pass `npm run desktop:smoke` (or `desktop:release` for packaging).
4. OHM changes: validate with `python -m oharness validate` and keep fixtures in sync.

Security reports: [`SECURITY.md`](SECURITY.md) — use GitHub private vulnerability reporting, not public issues.

---

## License

Public preview. Licensing for redistribution will be stated explicitly before a production release; until then treat the tree as source-available for evaluation and contribution under maintainer guidance.

---

<p align="center">
  <img src="website/assets/nilo.svg" width="48" alt="Nilo" /><br />
  <sub>Quiet, warm, precise — Nilo greets; the crew ships.</sub>
</p>
