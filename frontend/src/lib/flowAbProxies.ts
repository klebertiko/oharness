/**
 * Local human proxies for Flow A/B (ADR 0066 S10 / #369).
 * Observable signals only — never conversation content.
 */

export const FLOW_AB_PROXY_KINDS = [
  "focus_continuous",
  "context_switch",
  "interruption",
  "time_to_first_action",
] as const;

export type FlowAbProxyKind = (typeof FLOW_AB_PROXY_KINDS)[number];

export const FLOW_AB_FORBIDDEN_CONTENT_KEYS = [
  "message",
  "messages",
  "content",
  "prompt",
  "system_prompt",
  "transcript",
  "text",
  "body",
  "reply",
  "input",
  "output",
  "delta",
  "chat",
  "utterance",
] as const;

export type ShellDestination =
  | "chats"
  | "forja"
  | "studio"
  | "plugins"
  | "providers"
  | "settings";

export type FlowAbInterruptionReason =
  | "deferred_notice"
  | "operator_stop"
  | "operator_correction";

export type FlowAbProxyEvent =
  | {
      kind: "focus_continuous";
      at: number;
      duration_ms: number;
      destination: ShellDestination;
      run_id?: string;
    }
  | {
      kind: "context_switch";
      at: number;
      from: ShellDestination;
      to: ShellDestination;
      run_id?: string;
    }
  | {
      kind: "interruption";
      at: number;
      reason: FlowAbInterruptionReason;
      run_id?: string;
    }
  | {
      kind: "time_to_first_action";
      at: number;
      wait_ms: number;
      run_id?: string;
    };

const DESTINATIONS = new Set<string>([
  "chats",
  "forja",
  "studio",
  "plugins",
  "providers",
  "settings",
]);

const INTERRUPTIONS = new Set<string>([
  "deferred_notice",
  "operator_stop",
  "operator_correction",
]);

const FORBIDDEN = new Set<string>(FLOW_AB_FORBIDDEN_CONTENT_KEYS);
const KINDS = new Set<string>(FLOW_AB_PROXY_KINDS);

export class FlowAbProxyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlowAbProxyError";
  }
}

/** Strip / refuse any payload that could carry conversation content. */
export function sanitizeFlowAbEvent(raw: Record<string, unknown>): FlowAbProxyEvent {
  const kind = raw.kind;
  if (typeof kind !== "string" || !KINDS.has(kind)) {
    throw new FlowAbProxyError("unknown or missing proxy kind");
  }
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN.has(key)) {
      throw new FlowAbProxyError(`conversation content keys are forbidden: ${key}`);
    }
  }
  const at = raw.at;
  if (typeof at !== "number" || !Number.isInteger(at) || at < 0) {
    throw new FlowAbProxyError("at must be a non-negative int (ms)");
  }

  const runId = raw.run_id;
  const run_id =
    runId === undefined
      ? undefined
      : typeof runId === "string" && runId.length > 0 && runId.length <= 128
        ? runId
        : (() => {
            throw new FlowAbProxyError("run_id must be a short string");
          })();

  if (kind === "focus_continuous") {
    const duration_ms = raw.duration_ms;
    const destination = raw.destination;
    if (typeof duration_ms !== "number" || !Number.isInteger(duration_ms) || duration_ms < 0) {
      throw new FlowAbProxyError("duration_ms must be a non-negative int");
    }
    if (typeof destination !== "string" || !DESTINATIONS.has(destination)) {
      throw new FlowAbProxyError("destination is not a known shell destination");
    }
    return {
      kind,
      at,
      duration_ms,
      destination: destination as ShellDestination,
      ...(run_id ? { run_id } : {}),
    };
  }

  if (kind === "context_switch") {
    const from = raw.from;
    const to = raw.to;
    if (typeof from !== "string" || !DESTINATIONS.has(from) || typeof to !== "string" || !DESTINATIONS.has(to)) {
      throw new FlowAbProxyError("from/to must be known shell destinations");
    }
    return {
      kind,
      at,
      from: from as ShellDestination,
      to: to as ShellDestination,
      ...(run_id ? { run_id } : {}),
    };
  }

  if (kind === "interruption") {
    const reason = raw.reason;
    if (typeof reason !== "string" || !INTERRUPTIONS.has(reason)) {
      throw new FlowAbProxyError("interruption reason is not allowed");
    }
    return {
      kind,
      at,
      reason: reason as FlowAbInterruptionReason,
      ...(run_id ? { run_id } : {}),
    };
  }

  const wait_ms = raw.wait_ms;
  if (typeof wait_ms !== "number" || !Number.isInteger(wait_ms) || wait_ms < 0) {
    throw new FlowAbProxyError("wait_ms must be a non-negative int");
  }
  return {
    kind: "time_to_first_action",
    at,
    wait_ms,
    ...(run_id ? { run_id } : {}),
  };
}

/** True when a URL is the local sidecar (loopback), not the public network. */
export function isLocalSidecarUrl(url: string): boolean {
  try {
    const u = new URL(url, "http://127.0.0.1");
    const host = u.hostname;
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") return false;
    return u.pathname.startsWith("/flow/ab/");
  } catch {
    return false;
  }
}
