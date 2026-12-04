"use client";
import { NiloSprite, type NiloState } from "./NiloSprite";
import { tokens as fmtTokens } from "@/components/agent-run/format";
import { useI18n } from "@/i18n/store";
import type { MessageKey } from "@/i18n/translate";
import type { LiveActionParts } from "./liveAction";

const VERBS: Partial<Record<NiloState, string[]>> = {
  thinking: ["Thinking", "Hooting", "Pondering", "Perching on it", "Preening the plan", "Untangling", "Weaving the harness"],
  working: ["Working", "Wiring nodes", "Running checks", "Typing furiously", "Building"],
  waiting: ["Waiting for you"],
};

const PHASE_KEY: Record<Exclude<NonNullable<LiveActionParts["phase"]>, never>, MessageKey> = {
  thinking: "chat.thinking.phase.thinking",
  tool: "chat.thinking.phase.tool",
  writing: "chat.thinking.phase.writing",
  routing: "chat.thinking.phase.routing",
};

function formatElapsed(s: number) {
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

/**
 * Live run status: an animated Nilo, a rotating verb, and the run's elapsed
 * time + running token total. Both numbers are driven entirely by props —
 * `elapsed` (ms, from useRunStream()'s real clock) and `tokens` (the
 * run-wide `run.totals.tokens`) — this component keeps no clock and does no
 * token math of its own, so the verb/elapsed pairing can never drift from
 * the real run, and it never invents a reading: with `tokens` left
 * undefined, no token segment renders at all (never a fake "0 tok").
 *
 * Deliberate three-tier hierarchy (personality > current step > raw
 * metrics): the whimsical verb stays the loud headline; `detail` or the
 * structured live-action parts sit below as their own sentence; elapsed /
 * tokens / step time are demoted to small faint mono digits. The moving
 * parts are hidden from screen readers; they hear one stable line.
 */
export function ThinkingStatus({
  state = "thinking",
  detail,
  action,
  elapsed = 0,
  tokens,
  sober = false,
}: {
  state?: NiloState;
  /** Fallback sentence when structured `action` is not used (e.g. waiting on the provider). */
  detail?: string;
  /** Current node / phase / tool from `run.plan[cursor]` — only render what is present. */
  action?: LiveActionParts;
  /** Milliseconds since the run started (useRunStream().elapsed). */
  elapsed?: number;
  /** Run-wide running total (run.totals.tokens) — never a segment's own count. */
  tokens?: number;
  /** Flow sober clock: no per-second digits, no rotating verb (S6). */
  sober?: boolean;
}) {
  const { t } = useI18n();
  const elapsedSec = Math.floor(elapsed / 1000);
  const verbs = VERBS[state] ?? VERBS.thinking ?? [];
  const verb = sober ? (verbs[0] ?? "Working") : verbs[Math.floor(elapsedSec / 3) % verbs.length];
  const timeLabel = sober ? t("flow.time.running") : formatElapsed(elapsedSec);

  const actionLine = (() => {
    if (!action) return undefined;
    const bits: string[] = [];
    if (action.node) bits.push(action.node);
    if (action.phase) bits.push(t(PHASE_KEY[action.phase]));
    if (action.phaseDetail) bits.push(action.phaseDetail);
    if (action.tool) bits.push(t("chat.thinking.tool", { name: action.tool }));
    return bits.length ? bits.join(" · ") : undefined;
  })();
  const detailLine = actionLine ?? detail;
  const stepSec =
    action?.stepElapsedMs != null ? Math.floor(action.stepElapsedMs / 1000) : undefined;

  return (
    <div role="status" className="flex items-center gap-3" data-flow-sober={sober ? "on" : "off"}>
      <NiloSprite state={state} crop="face" cell={2} />
      <div className="min-w-0">
        <p className="text-title leading-5 text-ink">
          <span aria-hidden>{verb}…</span>
          <span className="sr-only">OHarness is working</span>{" "}
          <span aria-hidden className="font-mono text-body tabular-nums text-ink-mute">
            {timeLabel}
            {tokens !== undefined ? ` · ${fmtTokens(tokens)} tok` : ""}
            {stepSec !== undefined ? ` · ${t("chat.thinking.step", { time: formatElapsed(stepSec) })}` : ""}
          </span>
        </p>
        {detailLine && <p className="text-body leading-5 text-ink-mute">{detailLine}</p>}
      </div>
    </div>
  );
}
