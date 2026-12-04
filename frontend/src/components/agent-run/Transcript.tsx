"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ROLE_ICON, ROLE_VAR } from "@/lib/roles";
import { useI18n } from "@/i18n/store";
import { Badge, Button, type BadgeTone } from "@/components/ui";
import { pickChatProvider } from "@/components/agent/chatProvider";
import { useChatProviderStore } from "@/store/chatProviderStore";
import { useProviderStore, type Connection } from "@/components/providers/providerStore";
import css from "./agentRun.module.css";
import { SubagentTree } from "./SubagentTree";
import { TurnDiffPanel } from "./TurnDiffPanel";
import { clock, latency as fmtLatency, paragraphs, soberMinutes, tokens as fmtTokens, tokensPerSec as fmtTokPerSec } from "./format";
import { groupActivity, segmentActivity, summarizeGroup } from "./activity";
import { Gate } from "./Gate";
import { ToolCard } from "./ToolCard";
import { ToolOutput } from "./ToolOutput";
import { useActiveRunStore } from "@/store/activeRunStore";
import { useFlowStore } from "@/store/flowStore";
import { ProviderErrorLines } from "@/components/providers/ProviderError";
import { connectionLabel, isPinnedMismatch } from "./pinnedConnection";
import { rollupTotals, type TokenSource } from "./rollup";
import type { Block, FlowAdviceMark, FlowModeMark, RunState, Segment, ToolCall } from "./types";

type Translate = ReturnType<typeof useI18n>["t"];

/** `pct` on the wire is a fraction (0.82), the same figure engine.py and the budget router send. */
function percent(pct: number): number {
  return Math.round(pct * 100);
}

/** A status chip: the word is the meaning. The marker inside Badge is aria-hidden. */
function RunChip({ tone, children }: { tone: BadgeTone; children: string }) {
  return (
    <Badge tone={tone} className="h-auto max-w-full whitespace-normal text-left">
      {children}
    </Badge>
  );
}

function runtimeText(t: Translate, runtime: NonNullable<RunState["runtime"]>): string {
  const kind = runtime.kind === "cli" ? t("run.runtime.kind.cli") : runtime.kind === "api" ? t("run.runtime.kind.api") : runtime.kind;
  if (runtime.code === "cli_not_found") return t("run.runtime.fallback", { name: runtime.name });
  // Preferred path (empty code, empty reason) — or legacy wire with neither.
  if (!runtime.code && !runtime.reason) return t("run.runtime.chosen", { kind, name: runtime.name });
  // Missing/unknown code: never surface the backend `reason` as primary copy.
  return t("run.runtime.generic", { kind, name: runtime.name });
}

function skipText(t: Translate, skipCode: string | undefined): string {
  const detail = skipCode === "no_matching_condition" ? t("run.skip.noCondition") : t("run.skip.generic");
  return t("run.skip.chip", { reason: detail });
}

/* ── Marker ────────────────────────────────────────────────────────────────
   The glyph hanging off the spine. Shape carries state, colour carries role —
   so a run reads correctly in a screenshot, and would still read correctly to
   someone who cannot separate the nine role hues. */
function Marker({ segment }: { segment: Segment }) {
  const role = ROLE_VAR[segment.type] ?? "var(--ink-faint)";
  const s = segment.state;

  if (s === "gate") {
    return (
      <span
        className="relative z-10 block h-[9px] w-[9px] rotate-45 rounded-none border"
        style={{ borderColor: "var(--warn)", background: "var(--sub-100)" }}
        aria-hidden
      />
    );
  }
  if (s === "error") {
    return (
      <span
        className="relative z-10 block h-[9px] w-[9px] rounded-none"
        style={{ background: "var(--fault)" }}
        aria-hidden
      />
    );
  }
  if (s === "running") {
    return (
      <span
        className="relative z-10 block h-[9px] w-[9px] rounded-none border-2"
        style={{ borderColor: role, background: "var(--sub-100)" }}
        aria-hidden
      />
    );
  }
  if (s === "done") {
    return (
      <span
        className="relative z-10 block h-[9px] w-[9px] rounded-none"
        style={{ background: role }}
        aria-hidden
      />
    );
  }
  if (s === "skipped") {
    // A PASS/FAIL branch this run didn't take — deliberately distinct from
    // the hollow "pending" marker below it (same shape would read as "still
    // waiting", not "this path wasn't selected").
    return (
      <span
        className="relative z-10 flex h-[9px] w-[9px] items-center justify-center rounded-none border border-dashed"
        style={{ borderColor: "var(--ink-faint)" }}
        aria-hidden
      />
    );
  }
  return (
    <span
      className="relative z-10 block h-[7px] w-[7px] rounded-none border"
      style={{ borderColor: "var(--ink-faint)", background: "var(--sub-100)" }}
      aria-hidden
    />
  );
}

/* ── Tool call ─────────────────────────────────────────────────────────────
   One line per call. Machine-written throughout, so mono throughout: the name
   at ink, the arguments dimmed behind it, the result and duration hanging off
   the right edge where they line up into a column you can scan. */
function ToolRow({ call, transcriptRunId }: { call: ToolCall; transcriptRunId: string | null }) {
  const activeRunId = useActiveRunStore((s) => s.runId);
  // SEC gate 2026-09-24 (P2-FE-1): a control decision only ever targets the
  // *live* run — this card must not offer one for a replayed historical run
  // (HistoricalRunDetail.tsx) just because some *other* run happens to be
  // live right now. `runId` reaching ToolCard is null (buttons disabled)
  // unless this Transcript's own run genuinely is the active one.
  const runId = transcriptRunId !== null && transcriptRunId === activeRunId ? activeRunId : null;
  const [open, setOpen] = useState(false);
  // The composer's currently-selected connection — what a read result is fed
  // back to, hence what the card must disclose for a remote provider.
  const connections = useProviderStore((s) => s.connections);
  const chosenProviderId = useChatProviderStore((s) => s.chosenId);
  const connection = useMemo(() => {
    const pickedId = pickChatProvider(connections, chosenProviderId)?.id ?? null;
    return connections.find((c) => c.id === pickedId) ?? null;
  }, [connections, chosenProviderId]);
  // Chat tools broker calls (approval gate, denial, simulation) get the full
  // card — the approval card is a security surface (threat-model T5), not a
  // one-line log entry.
  if (call.approval || call.denied || call.simulated || call.origin) {
    return <ToolCard call={call} runId={runId} connection={connection} />;
  }
  const pending = call.ok === undefined;
  const failed = call.ok === false;
  const longArgs = call.args.length > 60;
  // Full result (exit, truncation, timeout, redactions, expandable body) lives
  // in ToolOutput below; the header only keeps a short status / duration.

  return (
    <div
      className="mt-1 rounded-control border border-line-soft bg-sub-200 py-[3px] pl-2 pr-2"
      style={failed ? { borderColor: "var(--fault)" } : undefined}
      data-tool-row={call.callId}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className="h-2.5 w-0.5 flex-none rounded-none"
          style={{
            background: pending ? "var(--signal)" : failed || call.timedOut ? "var(--fault)" : "var(--ink-faint)",
          }}
          aria-hidden
        />
        <span className="t-meta flex-none text-ink">{call.name}</span>
        <button
          type="button"
          disabled={!longArgs}
          onClick={() => setOpen((v) => !v)}
          className={`t-meta min-w-0 flex-1 text-left text-ink-mute ${open ? "" : css.argEllipsis} ${
            longArgs ? "hover:text-ink-mute" : "cursor-default"
          }`}
          title={longArgs ? "Expand" : undefined}
        >
          {call.args}
        </button>

        {pending ? (
          <span className="t-meta flex-none" style={{ color: "var(--signal-text)" }}>
            running
          </span>
        ) : (
          call.durationMs !== undefined && (
            <span className="t-meta flex-none text-ink-mute">{fmtLatency(call.durationMs)}</span>
          )
        )}
      </div>
      {!pending && <ToolOutput call={call} />}
    </div>
  );
}

/* ── Reasoning ─────────────────────────────────────────────────────────────
   Kept quiet: thin rule, muted ink. Finished nodes collapse to a toggle.
   Under Flow (S7 / ADR 0066 decision 7): collapsed by default even while
   streaming — presentation only; the reducer still keeps every chunk. */
function Reasoning({
  text,
  done,
  collapseDefault = false,
}: {
  text: string;
  done: boolean;
  /** When true (Flow on), stay closed until the person opens it. */
  collapseDefault?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const show = open || (!collapseDefault && !done);
  const label = collapseDefault ? t("flow.reason.toggle") : done ? "thought" : "thinking";
  return (
    <div className="mt-1.5">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        disabled={!collapseDefault && !done}
        aria-expanded={show}
        className="t-meta h-auto justify-start gap-1.5 px-0 text-ink-mute hover:bg-transparent hover:text-ink-mute disabled:cursor-default"
      >
        <span aria-hidden>{done || collapseDefault ? (show ? "▾" : "▸") : "▾"}</span>
        {label}
      </Button>
      {show && (
        <p
          className={`t-body mt-1 border-l pl-2.5 text-ink-mute ${css.prose}`}
          style={{ borderColor: "var(--line-soft)" }}
        >
          {text}
          {!done && <span className={css.caret} />}
        </p>
      )}
    </div>
  );
}

function FlowModeMarks({ marks }: { marks: FlowModeMark[] }) {
  const { t } = useI18n();
  if (!marks.length) return null;
  return (
    <div className="mb-2 flex max-w-full flex-wrap gap-1" data-flow-marks="mode">
      {marks.map((m, i) => {
        const base = m.on ? t("flow.mode.on") : t("flow.mode.off");
        const layers =
          m.on && m.layers.length > 0 ? ` · ${t("flow.mode.layers", { layers: m.layers.join(" · ") })}` : "";
        return (
          <RunChip key={`flow-mode-${i}-${m.epoch}`} tone={m.on ? "signal" : "neutral"}>
            {`${base}${layers}`}
          </RunChip>
        );
      })}
    </div>
  );
}

function FlowAdviceList({ items, labelOf }: { items: FlowAdviceMark[]; labelOf: (id: string) => string }) {
  const { t } = useI18n();
  if (!items.length) return null;
  return (
    <div className="mb-2 space-y-1" data-flow-marks="advice">
      <p className="t-meta text-ink-mute">{t("flow.advice.label")}</p>
      <ul className="flex flex-col gap-1">
        {items.map((a, i) => (
          <li
            key={`flow-advice-${i}-${a.nodeId}`}
            className="rounded-control border border-line-soft px-2 py-1.5"
          >
            <p className="t-meta text-ink">
              <span className="text-ink-mute">{labelOf(a.nodeId) || a.nodeId}</span>
              {" · "}
              <span>{a.action}</span>
              {a.reason ? ` — ${a.reason}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── Tool run ──────────────────────────────────────────────────────────────
   A run of consecutive tool calls inside one step. Two or more fold to one
   summary line: counts by verb, failed/denied counts, and (while live) the
   call in flight. A lone call renders as a plain row — through this same
   component, so when a second call streams in the first row keeps its tree
   position (and its expanded-detail state) instead of remounting. Rows stay
   mounted but `hidden` while the group is collapsed, for the same reason.
   Closed once finished; open by default when something failed; held open —
   and not collapsible — while any call is parked on the approval gate,
   because an approval card must never be hidden. */
function ToolRun({ calls, runId }: { calls: ToolCall[]; runId: string | null }) {
  const summary = summarizeGroup({ kind: "activity", calls });
  const multi = calls.length > 1;
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const forced = multi && summary.awaitingApproval;
  const open = !multi || forced || (userOpen ?? summary.failed > 0);
  const panelId = `activity-${calls[0].callId}`;
  return (
    <div className={multi ? "mt-1" : undefined}>
      {multi ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-disabled={forced || undefined}
          onClick={() => {
            if (!forced) setUserOpen(!open);
          }}
          className={`t-meta flex w-full min-w-0 items-center gap-1.5 text-left hover:text-ink ${
            summary.failed > 0 ? "" : "text-ink-mute"
          } ${forced ? "cursor-default" : ""}`}
          style={summary.failed > 0 ? { color: "var(--fault-text)" } : undefined}
        >
          <span aria-hidden className="flex-none">
            {open ? "▾" : "▸"}
          </span>
          <span className="min-w-0 truncate">{summary.label}</span>
          {summary.current && (
            <span className="min-w-0 flex-1 truncate" style={{ color: "var(--signal-text)" }}>
              · {summary.current}
            </span>
          )}
        </button>
      ) : null}
      <div
        id={panelId}
        hidden={!open}
        className={multi ? "ml-1 border-l pl-2" : undefined}
        style={multi ? { borderColor: "var(--line-soft)" } : undefined}
      >
        {calls.map((c) => (
          <ToolRow key={c.callId} call={c} transcriptRunId={runId} />
        ))}
      </div>
    </div>
  );
}

function BlockView({
  block,
  streaming,
  runId,
  collapseReason = false,
}: {
  block: Block;
  streaming: boolean;
  runId: string | null;
  collapseReason?: boolean;
}) {
  if (block.kind === "tool") return <ToolRow call={block.call} transcriptRunId={runId} />;
  if (block.kind === "reason") {
    return <Reasoning text={block.text} done={!streaming} collapseDefault={collapseReason} />;
  }
  const paras = paragraphs(block.text);
  return (
    <div className="mt-1.5 space-y-2">
      {paras.map((p, i) => (
        <p key={i} className={`t-body text-ink ${css.prose}`}>
          {p}
          {streaming && i === paras.length - 1 && <span className={css.caret} />}
        </p>
      ))}
    </div>
  );
}

/* ── One node ─────────────────────────────────────────────────────────────── */
function SegmentView({
  segment,
  first,
  last,
  onResolve,
  runId,
  labelOf,
  collapseReason = false,
}: {
  segment: Segment;
  first: boolean;
  last: boolean;
  onResolve: (decision: "approve" | "reject", note: string) => void;
  runId: string | null;
  labelOf: (nodeId: string) => string;
  collapseReason?: boolean;
}) {
  const { t, number } = useI18n();
  const Icon = ROLE_ICON[segment.type] ?? ROLE_ICON.agent;
  const role = ROLE_VAR[segment.type] ?? "var(--ink-faint)";
  const running = segment.state === "running";
  const pending = segment.state === "pending" || segment.state === "skipped";
  const items = useMemo(() => groupActivity(segment.blocks), [segment.blocks]);
  const lastItemIndex = items.length - 1;
  const stepActivity = useMemo(() => segmentActivity(segment.blocks), [segment.blocks]);
  const chips: { tone: BadgeTone; text: string }[] = [
    ...((segment.skipCode || segment.skipReason)
      ? [{ tone: "neutral" as const, text: skipText(t, segment.skipCode) }]
      : []),
    ...(segment.retriesOmitted
      ? [{ tone: "neutral" as const, text: t("run.retry.omitted", { n: segment.retriesOmitted }) }]
      : []),
    ...(segment.retries ?? []).map((retry) => ({
      tone: "warn" as const,
      text: t("run.retry", { attempt: retry.attempt, cap: retry.cap, target: labelOf(retry.target) }),
    })),
    ...(segment.warningsOmitted
      ? [{ tone: "neutral" as const, text: t("run.tokenWarning.omitted", { n: segment.warningsOmitted }) }]
      : []),
    ...(segment.warnings ?? []).map((warning) => ({
      tone: "warn" as const,
      text: t("run.tokenWarning", { pct: percent(warning.pct), tokens: number(warning.tokens), limit: number(warning.limit) }),
    })),
  ];

  return (
    <div className="grid grid-cols-[24px_minmax(0,1fr)]">
      <div
        className={`${css.gutter} ${first ? css.gutterFirst : ""} ${last ? css.gutterLast : ""}`}
      >
        <div className="flex h-5.5 items-center justify-center pl-[3px]">
          <Marker segment={segment} />
        </div>
      </div>

      <div className="min-w-0 pb-3">
        {/* Node header — label left, identity centre-dim, cost right.
            A skipped step stays dim, but its chips stay at full strength:
            the reason is the thing a person has to read. */}
        <div className={pending ? "opacity-45" : undefined}>
          <div className="flex h-5.5 min-w-0 items-center gap-2">
            <Icon size={12} strokeWidth={1.75} style={{ color: role }} className="flex-none" />
            <span className="t-title min-w-0 flex-none truncate text-ink">{segment.label}</span>
            <span className="t-meta min-w-0 flex-1 truncate text-ink-mute">
              {segment.intrinsic
                ? segment.type
                : `${segment.type} · ${segment.model || segment.adapter}`}
            </span>
            {stepActivity && (
              <span
                role="note"
                aria-label={`${segment.label} activity`}
                className="t-meta max-w-[55%] flex-none truncate"
                style={{ color: stepActivity.failed > 0 ? "var(--fault-text)" : "var(--ink-mute)" }}
              >
                {stepActivity.label}
              </span>
            )}
            {segment.restored && <span className="t-meta flex-none text-ink-mute">Restored from the earlier run</span>}
            {segment.state === "done" && !segment.restored && (
              <span className="t-meta flex-none text-ink-mute">
                {segment.latencyMs ? fmtLatency(segment.latencyMs) : null}
                {segment.tokens ? ` · ${segment.tokensEstimated ? "~" : ""}${fmtTokens(segment.tokens)} tok` : null}
              </span>
            )}
            {running && segment.phase && (
              <span className="t-meta flex-none" style={{ color: "var(--signal-text)" }}>
                {segment.phase}
                {segment.phaseDetail ? ` · ${segment.phaseDetail}` : ""}
              </span>
            )}
          </div>
        </div>

        {chips.length > 0 && (
          <div className="mt-1 flex max-w-full flex-wrap gap-1" role="status">
            {chips.map((chip, i) => (
              <RunChip key={`${chip.tone}-${i}`} tone={chip.tone}>
                {chip.text}
              </RunChip>
            ))}
          </div>
        )}

        <div className={pending ? "opacity-45" : undefined}>
          {items.map((item, i) =>
            item.kind === "activity" || item.kind === "tool" ? (
              // Keyed by the run's first call so a solo call that becomes a
              // group (second call arrives) is the same element, not a remount.
              <ToolRun
                key={`t-${item.kind === "activity" ? item.calls[0].callId : item.call.callId}`}
                calls={item.kind === "activity" ? item.calls : [item.call]}
                runId={runId}
              />
            ) : (
              <BlockView
                key={`b-${i}`}
                block={item}
                streaming={running && i === lastItemIndex}
                runId={runId}
                collapseReason={collapseReason}
              />
            ),
          )}

          {/* An intrinsic node has no adapter and therefore no stream — its
              output is the whole of it, so it is shown rather than hidden. */}
          {segment.intrinsic && segment.type !== "hitl" && segment.output && (
            <p className={`t-body mt-1.5 text-ink-dim ${css.prose}`}>{segment.output}</p>
          )}

          {segment.gate && <Gate segment={segment} onResolve={onResolve} />}

          {segment.error && (
            <div
              className="mt-1.5 rounded-control border px-2 py-1.5"
              style={{ borderColor: "var(--fault)" }}
            >
              <span className="t-label" style={{ color: "var(--fault-text)" }}>
                fault
              </span>
              {segment.failure ? (
                <div className="t-body mt-0.5 text-ink-dim">
                  <ProviderErrorLines code={segment.failure} />
                </div>
              ) : (
                <p className={`t-body mt-0.5 text-ink-dim ${css.prose}`}>{segment.error}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Rollup ────────────────────────────────────────────────────────────────
   Two ways of answering "what did this run cost": one number up top, then
   where it went underneath. Mirrors RunControls.tsx's own metric pattern
   (mono value + dim unit, reusing format.ts's formatters verbatim) rather
   than importing RunControls itself — that component also carries the
   Start/Stop/Step transport buttons, which belong to the composer bar
   (AgentStage.tsx), not a scrolling transcript log. */
function Metric({ value, unit }: { value: string; unit: string }) {
  return (
    <span className="t-meta flex items-baseline gap-1 px-2.5 first:pl-0">
      <span className="text-ink-dim">{value}</span>
      <span className="text-ink-mute">{unit}</span>
    </span>
  );
}

/** Distinct from the default rows — a node that ran on a connection other
    than the one the chat composer would use today. Amber like the rest of
    the panel's "notice this" vocabulary (gates, unreachable-node notices),
    not red like a fault: nothing went wrong, it is just worth knowing. */
function PinnedBadge({ label }: { label: string }) {
  return (
    <span
      className="t-meta inline-flex items-center gap-1 rounded-control border px-1.5 py-px text-ink-dim"
      style={{ borderColor: "var(--warn)" }}
      title={`Ran on a pinned connection different from today's chat default: ${label}`}
    >
      <span className="h-[5px] w-[5px] flex-none rounded-none" style={{ background: "var(--warn)" }} aria-hidden />
      pinned: {label}
    </span>
  );
}

/** Distinct from `PinnedBadge` on purpose (PROVIDER-FAILOVER story, AC#5):
    "pinned" means an author chose this connection; "failover" means the
    engine chose it *for* them because an earlier one failed — conflating the
    two vocabularies would hide the one thing this badge exists to disclose.
    Signal teal (the app's other identity colour, "live/confirmed") rather
    than warn amber ("notice this, unchanged") or fault red ("something is
    broken now") — a completed failover is neither of those, it is the run
    recovering the way it was configured to. */
function FailoverBadge({
  attempts,
  servedLabel,
  connections,
}: {
  attempts: NonNullable<Segment["failover"]>["attempts"];
  servedLabel: string;
  connections: Connection[];
}) {
  const rejected = attempts
    .map((a) => `${connectionLabel(connections, a.connectionId)} (${a.reason})`)
    .join("; ");
  return (
    <span
      className="t-meta inline-flex items-center gap-1 rounded-control border px-1.5 py-px text-ink-dim"
      style={{ borderColor: "var(--signal)" }}
      title={`Failover: ${rejected} rejected before this node ran on ${servedLabel}.`}
    >
      <span className="h-[5px] w-[5px] flex-none rounded-full" style={{ background: "var(--signal)" }} aria-hidden />
      failover: {attempts.length} tried
    </span>
  );
}

const TOKEN_SOURCE_COPY: Record<TokenSource, { label: string; title: string }> = {
  live: {
    label: "counting",
    title: "The run is still running: these figures are still moving and are not final.",
  },
  measured: {
    label: "tokens measured",
    title: "Token counts were reported by the provider, not guessed.",
  },
  estimated: {
    label: "tokens estimated",
    title:
      "At least one token count was estimated from the length of the output because the provider did not report usage.",
  },
  unconfirmed: {
    label: "tokens unconfirmed",
    title:
      "This run's record does not say whether its token counts were reported by the provider or estimated.",
  },
};

function RunRollup({ run, elapsed }: { run: RunState; elapsed?: number }) {
  const { t, plural } = useI18n();
  const flowOn = useFlowStore((s) => s.enabled);
  if (!run.startedAt) return null; // nothing has run yet — no honest total to show
  const totals = rollupTotals(run, elapsed);
  const copy = TOKEN_SOURCE_COPY[totals.tokenSource];
  // Under Flow: no pulse, no per-second clock (S6).
  const pulsing = !flowOn && totals.tokenSource === "live";
  const elapsedValue =
    totals.elapsedState === "running" && flowOn
      ? t("flow.time.running")
      : totals.elapsedState !== "unrecorded" && flowOn
        ? plural("flow.time.minutes", soberMinutes(totals.elapsedMs ?? 0))
        : clock(totals.elapsedMs ?? 0);
  return (
    <div className="mb-2 flex flex-wrap items-center divide-x divide-line-soft border-b border-line-soft pb-2">
      {totals.elapsedState === "unrecorded" ? (
        <span
          className="t-meta flex items-baseline gap-1 px-2.5 first:pl-0"
          title="The run finished, but its duration was not captured."
        >
          <span className="text-ink-dim">not recorded</span>
          <span className="text-ink-mute">duration</span>
        </span>
      ) : (
        <Metric value={elapsedValue} unit={flowOn ? "" : "elapsed"} />
      )}
      <Metric value={fmtTokens(totals.tokens)} unit="tok" />
      {totals.firstTokenMs != null ? (
        <Metric value={fmtLatency(totals.firstTokenMs)} unit={t("run.metric.ttft")} />
      ) : (
        <span
          className="t-meta flex items-baseline gap-1 px-2.5"
          title={t("run.metric.ttftMissingTitle")}
        >
          <span className="text-ink-dim" aria-hidden>
            —
          </span>
          <span className="sr-only">{t("run.metric.notCaptured")}</span>
          <span className="text-ink-mute">{t("run.metric.ttft")}</span>
        </span>
      )}
      {totals.tokensPerSec != null ? (
        <Metric value={fmtTokPerSec(totals.tokensPerSec)} unit={t("run.metric.tokPerSec")} />
      ) : (
        <span
          className="t-meta flex items-baseline gap-1 px-2.5"
          title={t("run.metric.tokPerSecMissingTitle")}
        >
          <span className="text-ink-dim" aria-hidden>
            —
          </span>
          <span className="sr-only">{t("run.metric.notCaptured")}</span>
          <span className="text-ink-mute">{t("run.metric.tokPerSec")}</span>
        </span>
      )}
      <Metric
        value={run.plan.length ? `${run.totals.nodesRun}/${run.plan.length}` : "—"}
        unit="nodes"
      />
      {/* Provenance of the token count, always on screen. "estimated" is
          reserved for counts that really were estimated; a duration that was
          never captured is reported in its own cell, not smeared onto this. */}
      <span className="t-meta ml-auto flex items-center gap-1.5 pl-2.5 text-ink-mute" title={copy.title}>
        <span
          className={`h-[5px] w-[5px] flex-none rounded-full ${
            totals.tokenSource === "measured"
              ? "bg-signal"
              : `bg-ink-faint${pulsing ? " animate-pulse" : ""}`
          }`}
          aria-hidden
        />
        {copy.label}
      </span>
    </div>
  );
}

function RouteDecisionProvenance({ decision }: { decision: NonNullable<RunState["routeDecision"]> }) {
  const source = decision.source === "laya" ? "Laya" : decision.source === "model_fallback" ? "model fallback" : "model";
  const reason =
    decision.reason === "unavailable"
      ? "Laya unavailable"
      : decision.reason === "provider_unavailable"
        ? "Provider unavailable; routed safely to Harness"
      : decision.reason === "low_confidence"
        ? "Laya confidence below threshold"
        : decision.reason;
  const confidence = decision.confidence == null ? null : `${Math.round(decision.confidence * 100)}% confidence`;
  const outcome = decision.engageHarness ? "Harness" : "Nilo";
  return (
    <div
      className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-control border border-line-soft px-2 py-1.5 text-ink-dim"
      role="group"
      aria-label="Routing decision provenance"
    >
      <span className="t-meta">{`decided by ${source}`}</span>
      <span className="t-meta text-ink-mute">{`selected ${outcome}`}</span>
      {confidence && <span className="t-meta text-ink-mute">{confidence}</span>}
      {reason && decision.reason !== "confident" && <span className="t-meta text-ink-mute">{reason}</span>}
    </div>
  );
}

/** Per-node latency + tokens as a real table, not another scroll of
    one-liners — same numbers the chronological view already shows inline
    per segment, laid out so they can be scanned and compared instead of
    read one at a time. Chronological (plan) order, not re-sorted by cost:
    this is an attribution of the run's own append-only event log, not a
    leaderboard. */
function MissingCell({ title, label }: { title: string; label: string }) {
  return (
    <span className="t-meta text-ink-dim" title={title}>
      <span aria-hidden>—</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function NodeBreakdown({
  segments,
  defaultConnectionId,
  connections,
  money,
}: {
  segments: Segment[];
  defaultConnectionId: string | null;
  connections: Connection[];
  money: (n: number) => string;
}) {
  const { t } = useI18n();
  if (!segments.length) return null;
  const missing = t("run.metric.notCaptured");
  return (
    <table className="mb-2 w-full border-collapse">
      <caption className="sr-only">{t("run.breakdown.caption")}</caption>
      <thead>
        <tr className="t-label text-ink-mute">
          <th scope="col" className="px-1.5 pb-1 text-left font-semibold">
            {t("run.breakdown.node")}
          </th>
          <th scope="col" className="px-1.5 pb-1 text-right font-semibold">
            {t("run.breakdown.latency")}
          </th>
          <th scope="col" className="px-1.5 pb-1 text-right font-semibold">
            {t("run.breakdown.cost")}
          </th>
          <th scope="col" className="px-1.5 pb-1 text-right font-semibold">
            {t("run.breakdown.input")}
          </th>
          <th scope="col" className="px-1.5 pb-1 text-right font-semibold">
            {t("run.breakdown.output")}
          </th>
          <th scope="col" className="px-1.5 pb-1 text-right font-semibold">
            {t("run.breakdown.ttft")}
          </th>
          <th scope="col" className="px-1.5 pb-1 text-right font-semibold">
            {t("run.breakdown.tokens")}
          </th>
        </tr>
      </thead>
      <tbody>
        {segments.map((s) => {
          const mismatch = isPinnedMismatch(s.connectionId, defaultConnectionId);
          const failover = s.failover?.attempts.length ? s.failover : undefined;
          const subscription = s.billing === "subscription";
          return (
            <tr key={s.nodeId} className="border-t border-line-soft">
              <td className="px-1.5 py-1">
                <span className="t-title text-ink">{s.label}</span>
                {mismatch && (
                  <span className="ml-2 inline-block align-middle">
                    <PinnedBadge label={connectionLabel(connections, s.connectionId!)} />
                  </span>
                )}
                {failover && (
                  <span className="ml-2 inline-block align-middle">
                    <FailoverBadge
                      attempts={failover.attempts}
                      servedLabel={connectionLabel(connections, s.connectionId!)}
                      connections={connections}
                    />
                  </span>
                )}
              </td>
              <td className="px-1.5 py-1 text-right">
                {s.latencyMs != null ? (
                  <span className="t-meta text-ink-dim">{fmtLatency(s.latencyMs)}</span>
                ) : (
                  <MissingCell title={t("run.breakdown.latencyMissingTitle")} label={missing} />
                )}
              </td>
              <td className="px-1.5 py-1 text-right">
                {subscription ? (
                  <MissingCell title={t("run.breakdown.costSubscriptionTitle")} label={t("run.breakdown.subscription")} />
                ) : s.costUsd != null ? (
                  <span className="t-meta text-ink-dim">{money(s.costUsd)}</span>
                ) : (
                  <MissingCell title={t("run.breakdown.costMissingTitle")} label={missing} />
                )}
              </td>
              <td className="px-1.5 py-1 text-right">
                {s.inputTokens != null ? (
                  <span className="t-meta text-ink-dim">{fmtTokens(s.inputTokens)}</span>
                ) : (
                  <MissingCell
                    title={
                      s.tokensEstimated
                        ? t("run.breakdown.splitEstimatedTitle")
                        : t("run.breakdown.splitMissingTitle")
                    }
                    label={missing}
                  />
                )}
              </td>
              <td className="px-1.5 py-1 text-right">
                {s.outputTokens != null ? (
                  <span className="t-meta text-ink-dim">{fmtTokens(s.outputTokens)}</span>
                ) : (
                  <MissingCell
                    title={
                      s.tokensEstimated
                        ? t("run.breakdown.splitEstimatedTitle")
                        : t("run.breakdown.splitMissingTitle")
                    }
                    label={missing}
                  />
                )}
              </td>
              <td className="px-1.5 py-1 text-right">
                {s.firstTokenMs != null ? (
                  <span className="t-meta text-ink-dim">{fmtLatency(s.firstTokenMs)}</span>
                ) : (
                  <MissingCell title={t("run.breakdown.ttftMissingTitle")} label={missing} />
                )}
              </td>
              <td className="px-1.5 py-1 text-right">
                {s.tokens != null && s.tokensEstimated ? (
                  <span className="t-meta text-ink-dim" title={t("run.breakdown.tokensEstimatedTitle")}>
                    ~{fmtTokens(s.tokens)}
                  </span>
                ) : (
                  <span className="t-meta text-ink-dim">{s.tokens != null ? fmtTokens(s.tokens) : "—"}</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/* ── The transcript ───────────────────────────────────────────────────────── */
export function Transcript({
  run,
  onResolve,
  elapsed,
}: {
  run: RunState;
  onResolve: (decision: "approve" | "reject", note: string) => void;
  /** Live-ticking ms from useRunStream — optional because a replayed
      historical run (HistoricalRunDetail.tsx) has no live clock at all and
      relies on `rollupElapsedMs` falling back to the backend-measured
      `totals.elapsedMs` instead. */
  elapsed?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const { t, locale } = useI18n();
  const money = (n: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(n);
  const labelOf = (id: string) => run.plan.find((s) => s.nodeId === id)?.label || id;

  const connections = useProviderStore((s) => s.connections);
  const chosenProviderId = useChatProviderStore((s) => s.chosenId);
  const defaultConnectionId = useMemo(
    () => pickChatProvider(connections, chosenProviderId)?.id ?? null,
    [connections, chosenProviderId]
  );
  const attributed = useMemo(
    () => run.plan.filter((s) => s.state === "done" || s.state === "error"),
    [run.plan]
  );
  const flowOn = useFlowStore((s) => s.enabled);
  /** Collapse reason when Flow is on now, or when this journal recorded Flow on (S7). */
  const collapseReason =
    flowOn || run.flowModes.some((m) => m.on);

  /* Follow the stream, but stop following the moment someone scrolls up — a
     transcript that yanks you back to the bottom while you are reading is a
     transcript you cannot read. */
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  });

  const shown = run.plan.filter((s) => s.state !== "pending" || run.status === "idle");
  const visible = shown.length ? shown : run.plan;

  return (
    <div ref={ref} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-2.5">
      {run.notices.map((n, i) => (
        <div
          key={i}
          className="mb-2 rounded-control border px-2 py-1.5"
          style={{ borderColor: "var(--warn)" }}
        >
          <span className="t-body" style={{ color: "var(--warn-text)" }}>
            {n}
          </span>
        </div>
      ))}

      {(run.runtime || run.budgetWarning) && (
        <div className="mb-2 flex max-w-full flex-wrap gap-1">
          {run.runtime && (
            <RunChip tone={run.runtime.code || run.runtime.reason ? "warn" : "neutral"}>
              {runtimeText(t, run.runtime)}
            </RunChip>
          )}
          {run.budgetWarning && (
            <span role="status">
              <RunChip tone="warn">
                {t("run.budgetWarning", {
                  pct: percent(run.budgetWarning.pct),
                  spent: money(run.budgetWarning.spentUsd),
                  limit: money(run.budgetWarning.limitUsd),
                })}
              </RunChip>
            </span>
          )}
        </div>
      )}

      <FlowModeMarks marks={run.flowModes} />
      <FlowAdviceList items={run.flowAdvice} labelOf={labelOf} />

      <RunRollup run={run} elapsed={elapsed} />
      {run.routeDecision && <RouteDecisionProvenance decision={run.routeDecision} />}
      <SubagentTree runId={run.runId} runLive={run.status === "running" || run.status === "starting"} status={run.status} subagents={run.subagents} />
      <NodeBreakdown
        segments={attributed}
        defaultConnectionId={defaultConnectionId}
        connections={connections}
        money={money}
      />

      {visible.map((s, i) => (
        <SegmentView
          key={s.nodeId}
          segment={s}
          first={i === 0}
          last={i === visible.length - 1}
          onResolve={onResolve}
          runId={run.runId}
          labelOf={labelOf}
          collapseReason={collapseReason}
        />
      ))}

      {run.turnDiff && <TurnDiffPanel runId={run.runId} turnDiff={run.turnDiff} />}
      {run.status === "complete" && (
        <div className="grid grid-cols-[24px_minmax(0,1fr)] pb-2">
          <div />
          <div className="t-meta flex items-baseline gap-2 text-ink-mute">
            <span className="h-px flex-1 bg-line-soft" aria-hidden />
            <span>run complete</span>
          </div>
        </div>
      )}
      {run.compactions.map((c, i) => (
        <div key={`compaction-${i}`} className="grid grid-cols-[24px_minmax(0,1fr)] pb-1">
          <div />
          <p className="t-meta text-ink-mute">
            {t("run.compacted", { before: fmtTokens(c.beforeTokens), after: fmtTokens(c.afterTokens) })}
          </p>
        </div>
      ))}
      {run.budget && (
        <div className="grid grid-cols-[24px_minmax(0,1fr)] pb-2">
          <div />
          <p role="status" className="t-meta" style={{ color: "var(--warn-text)" }}>
            {t("run.budgetExceeded", { used: fmtTokens(run.budget.usedTokens), max: fmtTokens(run.budget.maxTokens) })}
          </p>
        </div>
      )}
      {run.status === "stopped" && !run.budget && (
        <div className="grid grid-cols-[24px_minmax(0,1fr)] pb-2">
          <div />
          <div className="t-meta flex items-baseline gap-2" style={{ color: "var(--ink-mute)" }}>
            <span className="h-px flex-1 bg-line-soft" aria-hidden />
            <span>stopped — downstream nodes never ran</span>
          </div>
        </div>
      )}
    </div>
  );
}
