import type { ProviderErrorCode } from "@/components/providers/errorCatalog";
import type { NodeType } from "@/lib/types";

/** One tool invocation, from call to result. */
export interface ToolCall {
  callId: string;
  name: string;
  /** Raw args as the engine sent them (string or JSON-encoded object). */
  args: string;
  ok?: boolean;
  result?: string;
  durationMs?: number;
  /* ── chat tools broker (contract v1.1 §2.5) ── */
  /** Who asked: the model, or the user via a `/` preset. */
  origin?: "model" | "preset";
  /** Parsed from `args` when the tool is `exec` — shown one item per line on the approval card. */
  argv?: string[];
  /** Parsed from `args` when the tool is `read`. */
  path?: string;
  /** Present once the run parked on the approval gate for this call. */
  approval?: {
    reason: "exec" | "secret_pattern";
    risk: "normal" | "high";
    riskHints: string[];
    decision?: "approve" | "reject";
    note?: string;
  };
  /** The permission mode, not a person, let this command run without the approval gate. */
  autoApproved?: { mode: string; reason: string };
  denied?: { reason: "rejected" | "approval_timeout" | "policy" | "hook"; note: string; /** The permission mode that refused it (absent for a refusal that is not about the mode). */ mode?: string };
  /** The pre-tool hook that decided, from `tool_hook_decision` (one entry per hook evaluated, in order). */
  hooks?: { hookId: string; decision: "allow" | "block" | "skipped"; reason: string }[];
  truncated?: boolean;
  timedOut?: boolean;
  simulated?: boolean;
  redactions?: number;
  exitCode?: number | null;
}

/** `capabilities` event / `GET /chat/tools/capabilities` (contract v1.1 §2.1). */
export interface ToolCapabilities {
  workspace: { root: string; name: string } | null;
  provider_kind: "http" | "cli" | "mock";
  tools: { discover: boolean; read: boolean; exec: boolean };
  preset: { read: boolean; exec: boolean };
  reason: "ok" | "no-workspace" | "cli-adapter" | "provider-no-tools" | "mock";
  limits: Record<string, number>;
}

/**
 * A run of contiguous same-kind output inside one node.
 *
 * Streamed text is coalesced into the trailing block rather than appended as
 * one element per token — a 900-token answer is one paragraph to a reader, and
 * 900 DOM nodes to a browser.
 */
export type Block =
  | { kind: "reason"; text: string }
  | { kind: "text"; text: string }
  | { kind: "tool"; call: ToolCall };

/** One providerIds entry that was tried and rejected before the connection
    that actually served the turn (PROVIDER-FAILOVER story, AC#4). */
export interface FailoverAttempt {
  connectionId: string;
  reason: string;
}

export type SegmentState = "pending" | "running" | "gate" | "done" | "error" | "skipped";

export type Phase = "thinking" | "tool" | "writing" | "routing" | "";

export interface Segment {
  nodeId: string;
  type: NodeType;
  label: string;
  adapter: string;
  model: string;
  intrinsic: boolean;
  /** Which connection actually ran this node — carried on `node_start` once
      real resolution happens (backend/engine.py), same way `adapter`/`model`
      arrive late. Absent for a run_start preview segment, and absent
      entirely on the harness-off `/execute/direct` path, which resolves no
      connection at all (see runClient.ts's `DirectRunPayload`). A harness
      graph node can pin its own connection, different from the one the chat
      composer resolved — this is what lets a run's outcome be credited to
      the connection that actually produced it instead of whichever one the
      composer happened to have selected. */
  connectionId?: string;
  /** Present only when `connectionId` above is not this node's first
      `providerIds` entry — one or more earlier connections were tried and
      rejected first (backend/engine.py's `node_view["failover"]`, AC#4). A
      plain pin never carries this key at all (absent, not null/empty), so
      it is the one honest signal that distinguishes "pinned" from
      "failed over" — never inferred from connectionId alone. */
  failover?: { attempts: FailoverAttempt[] };

  state: SegmentState;
  /** A continued run took this node's output from the run it continues instead of executing it (`node_restored`). */
  restored?: boolean;
  phase: Phase;
  phaseDetail: string;

  blocks: Block[];
  output?: string;
  tokens?: number;
  /** Token provenance from `node_done.tokens_estimated`: true = approximated
      from output length, false = the provider reported it. Absent = the
      backend (or an older saved log) never said — unknown, not "real". */
  tokensEstimated?: boolean;
  /** Provider-reported input tokens (`node_done.input_tokens`). Absent when
      unmeasured or when the total was estimated — never invent 0 (#300). */
  inputTokens?: number;
  /** Provider-reported output tokens (`node_done.output_tokens`). Same
      absence rules as `inputTokens`. */
  outputTokens?: number;
  /** USD for this node when the catalog could price it (`node_done.cost_usd`).
      Absent for subscription seats and unknown models — never invent 0 for
      those. A real free local turn may carry `0`. */
  costUsd?: number;
  /** Catalog billing for the connection that served this node. Present when
      the backend said; `"subscription"` means the UI must not show a
      calculated USD cost (#416 / #300). */
  billing?: "subscription" | "credits" | "metered" | "none";
  /** Time to first streamed token, in ms (`node_done.first_token_ms`).
      Absent when unmeasured — a wire 0 is never stored as a measurement. */
  firstTokenMs?: number;
  /** Wall time of the node, only when the backend captured one. Absent means
      "not captured" — a 0 from the wire is never stored as a measurement. */
  latencyMs?: number;
  error?: string;
  /** The provider failure row (`provider_failure` mapped onto the catalog). Absent when the class named no cause. */
  failure?: ProviderErrorCode;
  /** Why a PASS/FAIL branch was not taken (`node_skipped.reason`). Absent when the engine did not say, including a pending node `harness_done` marks skipped. Truncated for storage. */
  skipReason?: string;
  /** Closed discriminator from `node_skipped.code` for i18n. Absent when the engine omitted it. */
  skipCode?: string;
  /** Gate fail-port loops (`gate_retry`), oldest→newest capped; older entries may be dropped. */
  retries?: { attempt: number; cap: number; target: string }[];
  /** How many older `gate_retry` rows were dropped to stay under the cap. */
  retriesOmitted?: number;
  /** This node's own token limit crossed 80% (`node_token_warning`). `pct` is the fraction the engine sends, not a 0–100 figure. */
  warnings?: { tokens: number; limit: number; pct: number }[];
  /** How many older `node_token_warning` rows were dropped to stay under the cap. */
  warningsOmitted?: number;

  gate?: {
    question: string;
    context: string;
    decision?: "approve" | "reject";
    note?: string;
  };

  startedAt?: number;
  endedAt?: number;
}

export interface Subagent {
  id: string;
  parentCallId: string;
  task: string;
  state: "running" | "done" | "cancelled" | "error";
  chars: number;
  tokens: number;
}

export interface TurnDiffFile {
  path: string;
  status: "added" | "modified" | "deleted";
  added: number;
  removed: number;
  binary: boolean;
  revertible: boolean;
  diff: string;
  diff_truncated: boolean;
}

export interface TurnDiff {
  files: TurnDiffFile[];
  omitted: number;
  /** False when the workspace was too large to snapshot fully. */
  complete: boolean;
}

export type RunStatus =
  | "idle"
  | "starting"
  | "running"
  | "gate"
  | "paused"
  | "stopped"
  | "complete"
  | "error";

export interface RouteDecision {
  source: "laya" | "model_fallback" | "model";
  reason: string;
  engageHarness: boolean;
  confidence: number | null;
  latencyMs: number | null;
}

/** One `flow_mode` SSE mark (ADR 0066 / S7) — which calls ran under Flow. */
export interface FlowModeMark {
  on: boolean;
  epoch: number;
  layers: string[];
  paraphrase: number | null;
  version: string;
}

/** One `flow_advice` evidence event from #336 — never a gate (ADR 0065 / S7). */
export interface FlowAdviceMark {
  nodeId: string;
  action: string;
  reason: string;
  takesStep: boolean;
  authority: string;
  facts?: {
    stop?: boolean;
    unsafe?: boolean;
    goal_met?: boolean;
    repeated?: boolean;
  };
}

export interface RunState {
  runId: string | null;
  status: RunStatus;
  /** The provider failure row of the last failed node or of the stream error. Absent when none named a cause. */
  failure?: ProviderErrorCode;
  /** What this run's provider/workspace can do with tools — from the `capabilities` event. */
  capabilities?: ToolCapabilities | null;
  mode: string;
  step: boolean;
  plan: Segment[];
  cursor: number;
  totals: {
    tokens: number;
    nodesRun: number;
    /** `harness_done.elapsed_ms`; 0 means the backend did not capture a duration. */
    elapsedMs: number;
    /** Run-wide token provenance (see Segment.tokensEstimated); absent = unknown. */
    tokensEstimated?: boolean;
  };
  startedAt: number | null;
  endedAt: number | null;
  /** Node the engine is parked before, in step mode. */
  awaitingStep: { nodeId: string; label: string; type: NodeType } | null;
  /** Operator instructions injected while the run was already moving. */
  steers: { text: string; atNode: string }[];
  notices: string[];
  /** Who made the Nilo-vs-Harness choice. Persisted as `route_decision`. */
  routeDecision: RouteDecision | null;
  /** CLI probe or API fallback (`runtime_selected`). `reason`/`code` empty when the preferred runtime was used; UI copy comes from `code`, never raw `reason`. */
  runtime: { kind: string; name: string; reason: string; code: string } | null;
  /** Spend is past 80% of the USD budget and the run is still allowed (`budget_warning` from the execution router). `pct` is a fraction. */
  budgetWarning: { spentUsd: number; limitUsd: number; pct: number } | null;
  /** The plan a Plan-mode run ended in (`plan_proposed`); nothing executes until a person approves it. */
  proposedPlan?: { planId: string; text: string };
  /** `plan_error`: the answer arrived but the sidecar could not keep it as a plan, so there is nothing to approve. */
  planNotSaved?: boolean;
  /** Children this run started (`subagent_*` events), in start order. */
  subagents: Subagent[];
  /** Set when the run reached its token ceiling (`budget_exceeded`). */
  budget: { maxTokens: number; usedTokens: number } | null;
  /** One entry per context compaction, in order. */
  compactions: { beforeTokens: number; afterTokens: number }[];
  /** What the turn changed in the workspace (`turn_diff`), if anything. */
  turnDiff: TurnDiff | null;
  /** `flow_mode` events in arrival order (S7). Empty on legacy runs that never emitted one. */
  flowModes: FlowModeMark[];
  /** `flow_advice` evidence in arrival order (S7). Never drives gates. */
  flowAdvice: FlowAdviceMark[];
}

export interface RunEvent {
  event: string;
  data: Record<string, unknown>;
}
