"use client";

import { create } from "zustand";
import { flowAbApi } from "@/lib/flowAbApi";
import type {
  FlowAbInterruptionReason,
  FlowAbProxyEvent,
  ShellDestination,
} from "@/lib/flowAbProxies";

/**
 * Opt-in A/B human proxies (ADR 0066 S10). Off until startSession.
 * Records only observable signals; never message bodies.
 */
export interface FlowAbProxyState {
  active: boolean;
  sessionId: string | null;
  hydrated: boolean;
  error: string | null;
  lastEvent: FlowAbProxyEvent | null;
  hydrate: () => Promise<void>;
  startSession: () => Promise<void>;
  endSession: () => Promise<void>;
  wipe: () => Promise<void>;
  recordContextSwitch: (input: {
    from: ShellDestination;
    to: ShellDestination;
    run_id?: string;
    at?: number;
  }) => Promise<void>;
  recordFocusContinuous: (input: {
    duration_ms: number;
    destination: ShellDestination;
    run_id?: string;
    at?: number;
  }) => Promise<void>;
  recordInterruption: (input: {
    reason: FlowAbInterruptionReason;
    run_id?: string;
    at?: number;
  }) => Promise<void>;
  recordTimeToFirstAction: (input: {
    wait_ms: number;
    run_id?: string;
    at?: number;
  }) => Promise<void>;
}

/**
 * Set on this device when an A/B session is started and cleared when it ends
 * or is wiped. Without it the shell never asks the sidecar about A/B at all.
 */
export const FLOW_AB_SESSION_MARKER_KEY = "forja.flowAb.session";

function hasSessionMarker(): boolean {
  try {
    return globalThis.localStorage?.getItem(FLOW_AB_SESSION_MARKER_KEY) === "1";
  } catch {
    return false;
  }
}

function setSessionMarker(active: boolean): void {
  try {
    if (active) globalThis.localStorage?.setItem(FLOW_AB_SESSION_MARKER_KEY, "1");
    else globalThis.localStorage?.removeItem(FLOW_AB_SESSION_MARKER_KEY);
  } catch {
    // Storage unavailable: the session simply is not resumed after a reload.
  }
}

function reason(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return "unreachable";
}

async function post(
  set: (partial: Partial<FlowAbProxyState>) => void,
  get: () => FlowAbProxyState,
  payload: Record<string, unknown>,
): Promise<void> {
  if (!get().active) return;
  try {
    const event = await flowAbApi.postEvent(payload);
    set({ lastEvent: event, error: null });
  } catch (err) {
    set({ error: reason(err) });
  }
}

export const useFlowAbProxyStore = create<FlowAbProxyState>((set, get) => ({
  active: false,
  sessionId: null,
  hydrated: false,
  error: null,
  lastEvent: null,

  hydrate: async () => {
    if (!hasSessionMarker()) {
      set({ active: false, sessionId: null, hydrated: true, error: null });
      return;
    }
    try {
      const s = await flowAbApi.getSession();
      if (!s.active) setSessionMarker(false);
      set({
        active: s.active,
        sessionId: s.session_id,
        hydrated: true,
        error: null,
      });
    } catch (err) {
      set({ active: false, sessionId: null, hydrated: true, error: reason(err) });
    }
  },

  startSession: async () => {
    try {
      const s = await flowAbApi.startSession();
      setSessionMarker(s.active);
      set({
        active: s.active,
        sessionId: s.session_id,
        hydrated: true,
        error: null,
      });
    } catch (err) {
      set({ error: reason(err) });
    }
  },

  endSession: async () => {
    try {
      await flowAbApi.endSession();
      setSessionMarker(false);
      set({ active: false, sessionId: null, error: null });
    } catch (err) {
      set({ error: reason(err) });
    }
  },

  wipe: async () => {
    try {
      await flowAbApi.wipe();
      setSessionMarker(false);
      set({ active: false, sessionId: null, lastEvent: null, error: null });
    } catch (err) {
      set({ error: reason(err) });
    }
  },

  recordContextSwitch: async (input) => {
    await post(set, get, {
      kind: "context_switch",
      at: input.at ?? Date.now(),
      from: input.from,
      to: input.to,
      ...(input.run_id ? { run_id: input.run_id } : {}),
    });
  },

  recordFocusContinuous: async (input) => {
    await post(set, get, {
      kind: "focus_continuous",
      at: input.at ?? Date.now(),
      duration_ms: input.duration_ms,
      destination: input.destination,
      ...(input.run_id ? { run_id: input.run_id } : {}),
    });
  },

  recordInterruption: async (input) => {
    await post(set, get, {
      kind: "interruption",
      at: input.at ?? Date.now(),
      reason: input.reason,
      ...(input.run_id ? { run_id: input.run_id } : {}),
    });
  },

  recordTimeToFirstAction: async (input) => {
    await post(set, get, {
      kind: "time_to_first_action",
      at: input.at ?? Date.now(),
      wait_ms: input.wait_ms,
      ...(input.run_id ? { run_id: input.run_id } : {}),
    });
  },
}));
