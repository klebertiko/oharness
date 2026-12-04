# Usage guide

OHarness has four destinations: **Chats** (`Alt+1`), **Studio** (`Alt+2`), **Providers** (`Alt+3`) and **Forja** (`Alt+4`). `Mod+K` opens the command palette and `?` lists every shortcut. Terms are defined in the [glossary](GLOSSARY.md).

## First run

1. Open **Providers** and connect one provider ([table below](#providers)).
2. Open **Chats** and talk to Nilo, the OHarness assistant. Nilo answers what it can and starts the loaded harness when the request needs the crew.
3. Open **Studio** to see or change the harness.

## Chats

- Pick the provider and model with the composer chip, which reads `{connection} · {model}`. **Auto** uses the first eligible connection, cloud before on-device. The list is grouped by connection, with a search ("Find a model"). `Enter` saves the model as that connection's default; `Shift+Enter`, or "This chat only" in the list, applies it to the open chat alone (the chip then says so). Connections that cannot answer yet appear under **Needs action**, nearest to ready first, each with one step ("Turn on", "Replace key", "Copy `ollama serve`"). Choosing one opens it in Providers; when nothing can answer, the composer shows the same step as a button. A local model that is not downloaded reads "Model not pulled" with a "Copy `ollama pull …`" step. Setup stays on Providers.
- The **harness** chip next to it chooses which harness runs this chat (or "No harness" to talk to the model directly). It applies from your next message; earlier replies keep the harness that wrote them. **Edit in Studio** opens the harness in use.
- Pick the **workspace** with the other chip: the folder the chat's tools read and run commands in. With no folder, tools use a scratch directory.
- **Own worktree** (off by default): with a harness and a folder, the run bar has a switch. On, that harness run works in its own Git worktree, so the folder is not touched; changes left behind are kept on a rescue ref. The switch is disabled while a run is in progress. Slash tools and Plan mode are not harness runs: they still use the folder.
- **Flow** (off by default): with a harness, the same bar has a switch. On, each step of a harness run records advice. The advice is evidence only: it does not skip a step, change a gate, or change what runs. The same switch is the global Flow state (`GET/PUT /flow/config` returns `enabled` and `epoch`; [ADR 0066](adr/0066-flow-global.md)). When on, every model call also gets a short English state preamble on `system_prompt` (layer A; measurement picks among ≥3 paraphrases). Each run streams a `flow_mode` event at start (and again if the switch changes mid-run) so the transcript shows which calls ran under Flow. The title bar switch (`Mod+Shift+F`, also in the palette and the status bar) turns it on for the whole app; with Flow on, non-blocking notices wait in a summary you can open later (keyboard too), and Stop, approvals, errors and ceilings stay as they are.
- **Flow A/B measurement** (off by default, local only): `Mod+K`, then "Start a Flow A/B session", records four observable signals while you work: time on one destination before you leave it, each switch between destinations, interruptions (a notice held back under Flow, a Stop) and how long a waiting Gate sat before you acted. It records destination names, counts and times only, never message, prompt or transcript text, and nothing leaves the device: events go to the local sidecar and are kept as JSONL under the app data directory, in `flow_ab/`. "End the Flow A/B session" stops recording; "Erase Flow A/B measurements" deletes the files. `GET /flow/ab/events` exports them for the A/B runner ([ADR 0066](adr/0066-flow-global.md), #369).
- **Queue**: type while a turn is running and press `Mod+Enter` (or Queue): the message waits in a visible list above the composer and runs after the current turn, one at a time, in order. Remove one with its button. If the turn stops or fails the queue pauses; Send next or Clear queue decides. The queue is kept if you reload or restart the app, and then it comes back **paused**: nothing runs until you press Send next. It holds 20 messages of up to 4000 characters each; past that the chat says so and keeps what you typed. Deleting the conversation clears its queue. Commands (`/exec`, `/read`) wait for the turn to finish.
- **Subagents** (off by default): turn it on and the model can hand tasks to child runs, up to four per run. The chat shows Nilo and each child with its state; **Cancel** stops one child and leaves the rest running.
- **Token ceiling** (no harness): a number in the toolbar. A run that reaches it stops with the status **Budget exceeded**. An invalid entry keeps the last valid ceiling and says so.
- **Files this turn changed**: after a turn in a workspace, the chat lists the files it changed with a diff and a one-time **Revert** per file. A file edited after the turn is left alone.
- Chat tools: `/exec` (run a command), `/read`, `/ls`. They run in the sidecar, never in the UI.
- **Permission modes** are per conversation, always visible beside the composer, and `Shift+Tab` cycles Ask, Auto and Plan. The six modes come from one table, [`backend/sandbox/permission_modes.json`](../backend/sandbox/permission_modes.json); the UI keeps a byte-identical copy that a test checks:

| Mode | Behaviour |
| --- | --- |
| Ask (default) | Every `/exec` waits for your approval. |
| Auto | A fixed allowlist runs without asking (read-only `git`, `ls`, `pwd`); in a workspace you marked trusted, also `npm`/`pnpm` test and run scripts and `pytest`. Anything else still asks. |
| Plan | `/exec` is refused; reading still works. The turn ends in a plan card (Approve plan, Discard plan). Nothing runs until you approve; approving moves the chat to Ask and sends the plan as the next turn. The chat cannot leave Plan while a plan waits. With no provider connected, Approve plan says so and keeps the plan waiting. With a harness on, Plan mode answers directly and the harness runs after approval. |
| Read-only | Listings and read-only `git` run on their own. Any command that could write is refused, and the chat shows the command and the reason. |
| Workspace write | `mkdir`, `touch`, `cp` and `mv` run without asking when every path stays inside the workspace. A path outside it, or any command Nilo cannot check, asks. |
| Full | Commands run without asking, inside and outside the workspace. High-risk commands, and commands that name a secret file, still ask. Choosing it needs a confirmation (`Escape` closes it from anywhere and returns focus to Full), and `Shift+Tab` never lands on it. |

  Reading a path that holds a secret always asks. The exact policy is in [`backend/sandbox/permission.py`](../backend/sandbox/permission.py).
- **Token ceiling**: the composer field sets the most tokens one run may use (100 to 10,000,000; empty means no ceiling, and the value is remembered). A run that reaches it stops at once and is marked **Budget exceeded** in the chat and in Run history. When a long tool conversation is compacted, the run shows the tokens before and after.
- **Tool hooks** (composer, *Tool hooks*): register a program that must exit 0 before a tool runs. If it fails or takes longer than its timeout (1 to 10 seconds), the tool does not run and the tool card says which hook blocked it. A hook runs without a shell and without your secrets, only ever vetoes (it cannot approve a command), and is stored by the sidecar, never read from a workspace. Edit changes a hook in place; a stored hook that no longer validates blocks every tool until you remove it and register it again. A simulated (mock) run starts no hook; the tool card says it was not run.
- **Turn diff**: when a turn changes files in the workspace, the run detail lists them with `+/−` counts and a diff you can open. **Revert** restores one file to how it was before the turn and leaves the others alone. It refuses (and says why) when the file changed again afterwards, when a link sits on its path, or when the folder is gone; binary and very large files are listed but cannot be reverted, except a file the turn created, which is deleted. Files named like secrets are never tracked. A run reopened from history shows which files were already reverted.

- **Subagents** (composer switch, off by default and remembered): lets Nilo hand tasks to helpers that work at the same time during the turn (up to 4, each one provider call with no tools). The run detail shows Nilo and each subagent with its live state; **Cancel** next to a running one stops only that one, and Nilo carries on with what the others return. Stopping the run ends all of them. Available for chats without a harness and with a provider that Nilo drives directly; with a provider that runs its own tools (a CLI), the turn says it ran without subagents. Their tokens count toward the run and its ceiling.
- Run history is stored locally and survives a restart; an interrupted run is marked as such ([details](product/durable-run-history.md)). **Activity** lists every run; open an interrupted one and choose **Continue as a new run** to start a linked run from its saved events (the original never changes).
- **Run detail** shows a retry (which attempt, and the step it went back to), a step that passed 80% of its own token limit, a spend warning while the run is still allowed, whether the run used a CLI or the API, and why a step was skipped. Each one is a word on the step, not a color by itself.

## Studio

Studio is where you design a harness: overview, canvas, inspector.

- **Starting points** lists the Agile Harness and the other bundled harnesses. **Open harness** always makes an editable copy; the bundled original never changes.
- The editor bar shows the harness name, its origin (Bundled harness, Draft or Saved harness) and unsaved changes.
- Actions: New, Open bundled harness, Import, Export (`.ohm`), Save (`Mod+S`), Save as…, Discard, Delete (both confirm), and **Use in chat** to make the open harness the one Chats runs.
- **Ask Nilo** (`Mod+I`) opens a panel where you describe a flow and Nilo proposes graph edits. Keep or Undo the proposal; it is one undoable step and is validated before it reaches the canvas. With no ready provider, an offline planner answers and the result is tagged *Offline draft*.
- `Mod+Enter` runs the harness; `Mod+Shift+M` cycles the execution mode (mock or live).
- Import and Export currently read and write JSON text inside the `.ohm` file; see [YAML migration](product/ohm-yaml-migration.md).

## Providers

Providers (`Alt+3`) lists your connections on the left and opens one on the right. On a narrow window the list is the screen: pick a connection to open it, and use **Providers** at the top to come back. Each connection shows one status word and, when something is missing, one button that fixes it (paste a key, turn on, choose a model, copy `ollama serve`, open billing, sign in). Under it, **Connection** holds the key, the endpoint and the on/off switch; **Models** holds the default model, with a filter for long lists; **Activity** shows the last tests and the spend.

- **Add a key.** Paste it into the key field and press **Save key**. It is stored by the sidecar and never shown again; you see its prefix and last four characters.
- **Remove a key.** **Remove** asks first, with **Cancel** selected.
- **Spend and the USD ceiling.** Runs on a subscription (Claude, Codex, Cursor, Ollama Cloud) count their tokens but stay outside the USD budget; only metered API connections count toward it.
- **Reported or estimated.** Each step's tokens and model are the ones the provider or CLI reported: Claude reports both; the HTTP providers report tokens; Codex reports tokens but no model (none of the `exec --json` events observed so far names one), so its step shows the model you asked for. cursor-agent's result format has not been checked against a successful run (its CLI needs a signed-in account), so its tokens and model are used only when the output carries them in a well-formed shape; otherwise the step is estimated and shows the requested model. When nothing usable is reported (no usage, or a malformed one), the count is estimated from the length of the answer. The spend ledger (`usage_records`) keeps a `tokens_estimated` column: `true` for an estimate, `false` for a reported count. Rows from before this column read `false`.
- **Sidecar not running.** A notice says so, with **Retry**; the rows then read "Can't check" instead of guessing.
- **Language.** English and Brazilian Portuguese. The choice is the one you saved, otherwise the browser language; `Mod+K`, then "Language", switches it. The catalogues cover the shell, Chats, Studio, the inspector, Cowork, Providers, Forja, and the Flow and worktree switches. The chat welcome ("What are we working on?") and some run notices, including the worktree lines in the transcript, are still English outside the catalogue. Issue #279 is open for the rest, including a native-speaker review.

| Vendor | Connects through |
| --- | --- |
| Anthropic | Local `claude` CLI (`claude login`); chat only, tools disabled |
| OpenAI | Local `codex` CLI (`codex login`); shell commands in a read-only sandbox |
| OpenRouter | API key |
| Ollama | Local daemon (default `http://127.0.0.1:11434/v1`); Ollama Cloud is a separate connection |
| Cursor | Local `cursor-agent` CLI; agent-only, on Windows through WSL2 |

**Your own connections.** Two more kinds can be added with your own id and endpoint: **OpenAI-compatible** (vLLM, LM Studio, a company gateway) and **Anthropic gateway** (Anthropic's Messages API behind your own host). Create one with `POST /providers/connections` on the sidecar (`provider` set to `openai-compatible` or `anthropic-gateway`; example in the README's Providers section). It then appears in Providers, where you paste its key.

- The key is kept only in the sidecar's secrets store, never in the connection or in the URL, and is sent only to that endpoint's host. To move a connection with a saved key to another host, remove the key first.
- The endpoint must be `http://` or `https://` with a host, and cannot contain a user or password, a query string or a fragment. An Anthropic gateway takes the base URL without `/v1`.
- Set a default model (up to 200 characters, no spaces or control characters); a run without one stops with an error. The name is up to 80 characters.

A node can pin an ordered list of providers; if one rejects the call the next is tried and the attempts appear in the run transcript. If nothing resolves the run stops at that node with an error and never swaps providers silently ([rule](product/provider-harness-rule.md)). API keys are stored by the sidecar's secrets store, never by the Tauri shell.

## Forja

Forja (`Alt+4`) is the local software factory. It shows work items on a board, an inbox of decisions that wait for a person, how the definition is set up (versions, secret names, agent memory) and metrics. Forja never merges on its own. Live runs stay in Chats. Scheduled and event automations run on this machine (`oharness forja automation`) and are not listed on this screen. Detail is in the [control room](forja/control-room.md) guide.

## Workspaces

A workspace is a folder on this device. Add one from the workspace chip in Chats. Trusting a workspace (needed for Auto to run project scripts) is a separate, explicit step with a warning, and you can revoke it in one click.

## Design system

The interface follows a documented design system: tokens, the brand book, a page per component family, a screen audit and a runnable reference. Start at [`docs/design-system/README.md`](design-system/README.md).
