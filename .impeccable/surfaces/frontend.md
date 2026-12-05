---
version: 1
slug: "frontend"
primary_target: "frontend"
related_targets: []
---

## Scope
All app surfaces (shell, first run, Chats, Connections, Studio + Nilo panel, Forja, Extensions, Settings) and their states. Mode: operate.

## Direction contract
THESIS: Proof beside every claim. Each state (connected, ready, saved, running, approved) sits next to the small detail that proves it (version, path, latency, count, command), in one neutral scale with a rare teal accent. Refuses the category default of a grey chat app where status is a coloured dot and nothing else.
OWN-WORLD: near-black #0A0A0A to near-white #FAFAFA in a fine neutral scale; hairline borders, no shadows on resting surfaces; one teal accent (#0F766E family) reserved for the primary action, the current place and the live state, used a handful of times per screen; Geist at two weights for UI, Geist Mono at 11–13px only for proof lines, code and paths; 6–8px radii; ghost secondaries, one solid primary.
STORY: the person understands at a glance who answers, under which harness, what it costs and what is waiting on them, and acts on the one primary in view.
FIRST VIEWPORT: Chats: left rail of destinations (current marked by a 2px teal inset), sessions grouped by project with provider and age as proof, conversation column with a header carrying the connection and its proof line, transcript with tool steps and an approval card showing the exact command and folder, composer with connection and harness chips each carrying a proof line.
FORM: monochrome product canon with proof pairing (catalog challenger, chosen by the owner over the assigned direction), seed:bcd986fe0b1aa55f
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Constraints
pt-BR first, English complete. Both themes (dark and light) from the same scale. WCAG 2.2 AA. Self-hosted fonts, no CDN at runtime. Reference apps are never copied or named.
