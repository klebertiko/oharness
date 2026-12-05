# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(Desktop app: a Next.js static export inside a Tauri v2 window on Windows, NSIS installer. The design language is web, not native.)

## Users

Two audiences, served in layers (owner decision, 2026-12-05):

- **Anyone who wants an agent to do work**, including people who do not know what a CLI or an API key is. The first run, Chats and Connections must work for them without jargon.
- **Developers who already use AI CLIs and plans** (Claude, Codex, Cursor, Gemini, Ollama) and want to orchestrate agents and design their own harnesses. Studio, Forja and Extensions reveal technical depth for them.

The surface starts simple for everyone; depth is revealed, never required.

## Product Purpose

OHarness is a desktop agent workspace. People talk to agents in Chats, using the model plans they already pay for or free local models, and design how the work is done as a **harness** (agents, gates, human checkpoints, skills, signals) in the Studio. Success: a first-time person is talking to a working agent within a minute, and a developer can turn a way of working into a saved, portable harness (`.ohm`).

## Positioning

Everything is a harness. The way work gets done is a visible, editable object, not hidden prompt plumbing: a chat runs under a harness that can be switched, inspected and redesigned in the Studio, and that design is exportable. It runs locally on the person's own connections, with no account of ours.

## Operating Context

- Windows desktop, often next to an IDE and terminals; long sessions.
- Connections: CLI subscriptions (claude, codex, cursor), local runtimes (Ollama on :11434, LM Studio on :1234), API keys (OpenRouter, xAI, DeepSeek, Gemini, Ollama Cloud).
- A working folder per chat; approval cards before anything runs; files and diffs in the transcript.
- First run target (gabarito A1–A8, issue #601): two paths only (free on this computer × my subscription), auto-detected connections with one action each, one dominant primary, errors that say nothing changed locally.

## Capabilities and Constraints

- Destinations: Chats (home), Forja, Studio (canvas + Nilo panel), Extensions, Connections, Settings.
- States every screen must design: empty, loading, error, offline/sidecar down, first run.
- i18n: pt-BR first, English complete; every string in the catalogs.
- Terminology is binding (see `docs/GLOSSARY.md` and `CONTEXT.md`): harness, bundled harness, saved harness, node, step, agent, gate, HITL, skill, signal, OHM.
- Copy never uses "framework", "template", "preset", "sample", "starter" for what the product ships: everything is a harness.

## Brand Commitments

- Name: OHarness. Assistant: **Nilo**, a small owl; quiet, warm, precise; voice in `SOUL.md`. Never call the assistant "Copilot".
- Existing mascot sprite and owl mark under `brand/` (kept; superseded brand assets move to `legacy/`, never deleted).
- Reference apps are studied for how a flow works, never copied, never named in anything public.

## Evidence on Hand

- No customers, testimonials, usage figures or benchmarks exist. Do not invent any. Scores and metrics are measured or not stated.
- Bundled harnesses: Agile Harness, Agent + review; real provider list in the sidecar.

## Product Principles

1. Working in one minute: the first run ends in a live chat, not a settings page.
2. Pick anything, fix it in place: no dead ends; a choice that is not ready opens its setup where it was chosen.
3. The harness is visible: what will run, who answers and what it costs are always readable.
4. Depth on request: technical detail is one step away, never in the first layer.
5. Honest state: nothing claims to be connected, saved or done unless it is.

## Accessibility & Inclusion

WCAG 2.2 AA: contrast checked in both themes (`scripts/contrast.mjs`), full keyboard reach, visible focus, reduced motion respected, axe clean on every screen.
