# DESIGN — OHarness

The design system for every surface of the OHarness desktop app. It replaces the
previous direction (kept at `docs/design/legacy/design-legacy.md`). Product truth
lives in `PRODUCT.md`; terminology in `docs/GLOSSARY.md` and `CONTEXT.md`; Nilo's
voice in `SOUL.md`. Tokens are implemented in `frontend/src/app/globals.css` and
mirrored in `docs/design-system/tokens.json` (parity checked by
`node scripts/design-tokens.mjs --check`).

## 1. Direction: Prova

**Proof beside every claim.** Every state the app asserts (connected, ready,
saved, running, waiting on you, approved) sits next to the small detail that
proves it: a version, a path, a latency, a count, the exact command. The app is
almost colourless: one fine neutral scale and one rare teal accent. Personality
comes from precision, not decoration.

What this refuses: a grey chat app where status is a coloured dot and nothing
else; cards inside cards; badges that say "Included" in a code font; a second
button that looks as loud as the first.

Mode: **Operate**. The tool disappears into the task. Standard controls, standard
navigation, consistent vocabulary screen to screen.

### The proof line (the signature)

A proof line is the one recurring device that makes the app recognisable.

- Anatomy: a claim in UI text (`Claude · pronto`), then, in the same row or right
  under it, the proof in `--font-mono` 11–12px, `--ink-mute`, segments separated
  by ` · ` (`claude 2.1.4 · C:\…\claude.exe · 312 ms`).
- Where it appears: connection chips and headers, session rows (provider · age),
  harness chips (`5 agentes · 2 gates`), tool steps (`212 linhas · 41 ms`),
  approval cards (command and folder), run budget (`38k de 200k tokens`), saved
  state (`salvo · 14:02`).
- Rules: proof is real data or absent, never decorative or invented. Paths are
  middle-truncated, never end-truncated; the full value is in a tooltip and
  copyable. A proof line never carries an action; actions are buttons.
- For the first layer (people who do not know what a CLI is), the claim is plain
  language and the proof is still there but quiet; it is never the only text.

## 2. Colour

Strategy: **Restrained**. Neutrals carry 95%+ of every screen; the accent does
three jobs only: the primary action, the current place (navigation, selection)
and live state. A screen shows the accent a handful of times, never as a fill
behind content.

Scene that decides the default theme: a developer or a curious person at a
Windows desktop, next to an IDE and terminals, for long sessions, often in the
evening. **Dark is the default**; light is complete and derived from the same
scale, not a separate design.

### Neutral scale (chroma 0, no warm or cool tint)

| Token | Dark | Light | Job |
|---|---|---|---|
| `--sub-000` | `#0A0A0A` | `#FAFAFA` | app ground |
| `--sub-100` | `#111111` | `#FFFFFF` | panes, composer, cards |
| `--sub-200` | `#171717` | `#F4F4F5` | hover, selected row |
| `--sub-300` | `#1F1F1F` | `#EBEBEB` | pressed, code blocks |
| `--sub-400` | `#2A2A2A` | `#E0E0E0` | raised controls |
| `--line-soft` | `#1F1F1F` | `#EBEBEB` | dividers inside a pane |
| `--line` | `#262626` | `#E0E0E0` | hairline borders |
| `--line-strong` | `#404040` | `#A3A3A3` | input borders, approval card |
| `--ink` | `#FAFAFA` | `#0A0A0A` | primary text |
| `--ink-dim` | `#D4D4D4` | `#262626` | body in transcript |
| `--ink-mute` | `#A3A3A3` | `#525252` | proof lines, secondary labels |
| `--ink-faint` | `#8A8A8A` | `#6B6B6B` | placeholder, disabled (still ≥ 4.5:1 on its ground for text) |

### Accent and state

| Token | Dark | Light | Job |
|---|---|---|---|
| `--signal-fill` | `#0F766E` | `#0F766E` | primary button fill, current-nav inset |
| `--signal-fill-ink` | `#FAFAFA` | `#FFFFFF` | text on the fill |
| `--signal` | `#2DD4BF` | `#0F766E` | live dot, focus ring, accent text |
| `--ok` | `#4ADE80` | `#15803D` | success proof |
| `--warn` | `#FBBF24` | `#B45309` | degraded, needs attention |
| `--fault` | `#F87171` | `#B91C1C` | error, failed run |

State is never colour alone: every state also has a word (`pronto`, `aguardando
você`, `falhou`) and, where it is a mark, a shape (filled dot live, ring
pending, struck dot off). Violet and lavender are not used anywhere.

Role colours of Studio nodes (agent, gate, HITL, skill, connector) are
desaturated neutrals with a one-letter glyph; only the selected node and the
active route in a run use the accent.

## 3. Type

- **Geist** (UI, two weights: 400 and 600) and **Geist Mono** (400) for proof
  lines, code, paths and numbers in tables. Self-hosted under `frontend/src/app/fonts/`
  with their SIL OFL licences, `latin` subset, metrics-matched fallback. No
  display face: the wordmark is the owl mark plus `OHarness` in Geist 600.
- Fixed rem scale, ratio ~1.15, no fluid type:

| Role | Size / line | Weight | Use |
|---|---|---|---|
| `t-title` | 20 / 28 | 600 | screen title (one per screen) |
| `t-heading` | 16 / 24 | 600 | section heading |
| `t-body` | 14 / 20 | 400 | default UI and transcript |
| `t-label` | 13 / 18 | 600 | buttons, field labels, list titles |
| `t-small` | 12 / 16 | 400 | helper text |
| `t-proof` | 11 / 16 mono | 400 | proof lines, kbd, counts |
| `t-code` | 13 / 20 mono | 400 | code, commands, paths in cards |

- Sentence case everywhere. Numbers tabular. Prose measure ≤ 72ch in the
  transcript and in empty-state text.

## 4. Space, shape, elevation

- **4px base cell.** Spacing tokens 4, 8, 12, 16, 24, 32, 48. Components snap to
  the cell; nothing uses an off-scale value.
- Radii: controls 6px, cards and composer 8px, menus and popovers 8px, pills
  only for chips (999px). Nothing above 8px except the owl's square pixels (0).
- Elevation: resting surfaces have **no shadow**; separation is the hairline
  `--line`. Only floating layers (menu, popover, dialog, toast) get one soft
  shadow plus `--line-strong` border.
- Nesting: two boxes deep at most. A card never sits inside a card.

## 5. Layout and shell

- Shell, left to right: **destination rail** (220px, collapsible to 56px icons
  with labels on hover/tooltip): Conversas, Forja, Studio, Extensões at top;
  Conexões and Ajustes at bottom; current destination = 2px `--signal-fill`
  inset plus `--sub-200` row. Then the **context column** (280px, resizable
  240–360) that belongs to the destination (sessions by project, harnesses,
  connections list). Then the **work area**.
- Work-area header (56px): title, its proof line, and at most two actions on the
  right. No breadcrumbs in a two-level app.
- Search is a command palette (`Ctrl K`), not a header field.
- Window title bar is the native Tauri bar; nothing is drawn inside it.
- Responsive (window widths): ≥1280 full shell; 960–1279 rail collapses to
  icons; <960 the context column becomes a sheet opened from the header.

## 6. Components

Every interactive component ships with default, hover, focus-visible, active,
disabled, loading and error. Existing primitives in `frontend/src/components/ui/`
keep their APIs and are restyled to this system; new ones are added there, never
inline in a screen.

- **Button**: `primary` (solid `--signal-fill`, one per view), `secondary`
  (hairline, transparent), `ghost` (text only, for toolbars), `danger`
  (hairline + `--fault` text; solid only inside a confirm). Height 32 (28 in
  dense rows). Label is a verb plus an object.
- **Chip** (new): pill with a claim and an optional proof; clickable chips open
  a menu (connection, harness, model). Never used as a status-only badge.
- **ProofLine** (new): the signature (section 1), one component used everywhere.
- **StatusMark**: filled dot, ring, struck dot; always paired with a word.
- **ListRow**: title, proof line, trailing meta; selected = `--sub-200` plus
  `--line` outline.
- **Card**: `--sub-100`, `--line` border, 8px radius, 16px padding. The
  **approval card** uses `--line-strong`, shows the exact command in `t-code`
  and the folder as proof, and has Aprovar (primary) / Recusar (secondary).
- **Composer**: one surface; text area, then a row of chips (connection,
  harness) and the send button right. Enter sends, Shift+Enter new line,
  messages queue while an agent is busy (the queue shows as proof:
  `2 na fila`).
- **Inputs, select, switch, segmented, tabs, menu, popover, dialog, sheet,
  toast, tooltip, skeleton**: standard behaviour, hairline styling, 6px radius,
  focus ring 2px `--signal` with 2px offset.
- **EmptyState**: one sentence of what goes here, one primary action, optional
  owl. Never "nothing here".
- **Skeleton** for loading content, never a centred spinner over content.

## 7. Nilo

Nilo is the small pixel owl (teal `#2BB3A8` and amber `#E8A33C` square pixels,
`brand/`). These two colours belong to the sprite only, never to the UI. Nilo
appears in: the first run, empty states, and as the author name in the
transcript. Never as a decoration on working screens. Voice: `SOUL.md`. Never
called "Copilot".

## 8. States every screen designs

| State | Treatment |
|---|---|
| First run | one thing on screen at a time; two paths only (free on this computer × my subscription); detected connections listed with one action each; one dominant primary (issue #601, A1–A8) |
| Empty | EmptyState with the next action |
| Loading | skeleton in place of the content's shape |
| Error | inline under the thing that failed, plain words, what did not change, one retry |
| Offline / sidecar down | a single banner under the header: what still works, the retry with proof (`tentando de novo em 5 s`) |
| Waiting on you | approval card in the transcript plus a count on the session row |

## 9. Motion

150–200ms, ease-out, for state changes only (hover, open, expand, a step
completing). No page-load choreography, no scroll-linked motion, no decorative
loops. The live dot may pulse once per state change, not continuously.
`prefers-reduced-motion`: every transition becomes instant.

## 10. Copy and i18n

- pt-BR is the source language; English is complete. Every string lives in
  `frontend/src/i18n/messages.*.ts`; no literal UI text in components.
- Everything the product ships, shows or opens is a **harness**; never
  framework, template, preset, sample or starter.
- First layer in plain words (no "CLI", "endpoint", "API key" before the person
  chooses that path); technical terms appear in proof lines and in Studio,
  Forja and Extensions.
- Errors say what happened, what did not change, and the one next step.

## 11. Accessibility

WCAG 2.2 AA in both themes: text ≥ 4.5:1, UI and focus ≥ 3:1 (pairs in
`frontend/src/design-system/contrastPairs.ts`, checked by tests and
`frontend/scripts/contrast.mjs`). Full keyboard reach, visible focus, roles and
names on every control, no tabindex above 0, axe clean on every screen.

## 12. DX: how screens are built and checked

- Screens compose primitives from `components/ui`; no screen-local colours,
  radii or font sizes (guardrails test).
- One PR per screen or flow, in this order: first run → Chats → Connections →
  Studio → Forja → Extensions → Settings.
- Each PR carries before/after captures from `frontend/scripts/capture-ui.mjs`
  and `capture-onboarding.mjs` (both themes, 1440x900), its e2e under
  `frontend/scripts/e2e-*.mjs`, QA and SEC reviews in fresh context with
  mutation on the key points, and a blind A/B critique anchored at 8/10.
