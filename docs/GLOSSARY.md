# Glossary

Short reader's version of [`CONTEXT.md`](../CONTEXT.md), which is the source of truth; if they differ, `CONTEXT.md` wins.

Two rules shape every word below:

- **Everything is a harness.** What the product ships, shows or opens is a harness, never a framework, template, preset, sample or example. The bundled ones are **Bundled harnesses**.
- **The assistant is Nilo.** Nilo greets, drafts harnesses in Studio and answers in chat. Nilo is not a role in the crew and is never called Copilot, AI assistant or bot.

| Term | Meaning |
| --- | --- |
| **OHarness Model (`.ohm`)** | The Studio document that draws a harness and can export it, including as a Plugin. The layer that says how tasks and requests are served, on top of Claude, Codex, or DeepSeek Harness. |
| **Plugin** | A harness package: agents, skills, scripts, hooks, commands, MCP, and instructions (mattpocock/skills, skills-framework, superpowers, claude-mem). |
| **Cordis Plugin** | Code that extends a Node host, in the manner of DeepSeek Harness. Not a Plugin. |
| **Harness** | Agents, Gates, HITL, Skills and Signals composed to orchestrate work. |
| **Bundled harness** | A harness that ships in the app. Opening it makes an editable copy. The Agile Harness is the first one. |
| **Starting points** | The Studio overview section listing the bundled harnesses. |
| **Saved harness / draft** | A harness kept on this device / one not saved yet. |
| **Node, Step** | A Node is a piece on the canvas; a Step is one Node's turn in a run. |
| **Agent** | A role-bound actor (PO, BE, QA…). |
| **Gate** | A blocking checkpoint with PASS/FAIL routing. |
| **HITL** | The human authority piece (merge, acceptance); not an Agent. |
| **Skill** | A named capability an Agent may invoke. |
| **Token ceiling** | The most tokens a run may use before it stops with the status `budget_exceeded`. Set in the composer; applies to harness-off and harness runs. |
| **Signal** | A typed exit state on an edge. |
| **Connector** | An McpServer or a Tool in the Connections dock. |
| **Hook** | A program you register that must exit 0 before a tool runs. An error or a timeout blocks the tool, and the run records which hook decided. |
| **Provider** | A registered LLM backend with credentials (shown on Providers). |
| **Workspace** | The folder on this device a chat's tools read and run in. |
| **Turn diff** | The files a turn changed in the workspace, each with its diff. **Revert** restores one file on its own. |
| **Studio, Chats, Providers, Forja** | The four destinations of the app. |
| **Permission mode** | How much a chat may do on its own: Plan, Read-only, Ask, Auto, Workspace write, Full. |
| **Needs action** | The model picker's group of connections one step from working, with that step. |
| **Queue** | Messages typed during a turn; they run after it, in order. |
| **Activity** | Every run in one list, with Continue as a new run. |
| **Design system** | The tokens, components and rules the interface follows: [`docs/design-system/`](design-system/README.md). |
| **Nilo** | The OHarness assistant. |
| **Subagent** | A task Nilo hands to a helper that works alongside it during one turn. The run detail shows Nilo and each subagent with its live state, and Cancel stops one subagent without ending the turn or the others. |
| **Forja** | The local software factory: work items move through stages with human checkpoints, never merging on their own. A proper name, the same in every language. |
| **Work item** | One task of the Forja, with the text it came from kept as untrusted data; it ends only with a merge someone observed or confirmed. |
| **Foreman** | The Forja agent that plans the shortest path of stages; it proposes and the code checks. It is not Nilo. |
| **Forja agent** | A long-lived actor of the Forja described in `.oharness/forja` (not the Agent node of a harness). |
| **Flow** | Shared focus state for you and the models (ADR 0066). Off by default; never a gate. Global switch via `GET/PUT /flow/config` (`enabled` + `epoch`). When on, model calls may receive a state preamble (layer A) and, when the call site supplies meta and `FLOW_LAYERS` includes B, task framing (goal, ready criterion, feedback channel). Each run journals a `flow_mode` event with the layers in effect. Advisory `flow_advice` evidence from the earlier rules switch remains separate and never steers the graph. |

Code may keep older words (`example` in the `/bundles/examples` route, `copilot` in some module names); only text a person reads follows this glossary. Retired UI wording is mapped in the Copy standard of `CONTEXT.md`.
