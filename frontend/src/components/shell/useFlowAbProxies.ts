"use client";

import { useEffect, useRef } from "react";
import { useFlowAbProxyStore } from "@/store/flowAbProxyStore";
import { useFlowDeferredStore } from "@/store/flowDeferredStore";
import type { Destination } from "./routes";

/**
 * Feeds the opt-in A/B proxies (ADR 0066 S10) from the shell: time spent on a
 * destination before leaving it, the switch itself, and each non-blocking
 * notice held while Flow is on. Only destination names, counts and times are
 * sent, and nothing at all unless an A/B session was started explicitly.
 */
export function useFlowAbProxies(section: Destination, now: () => number = Date.now): void {
  const active = useFlowAbProxyStore((s) => s.active);
  const entered = useRef<{ section: Destination; at: number } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Hydration runs once, deliberately
  useEffect(() => {
    void useFlowAbProxyStore.getState().hydrate();
  }, []);

  useEffect(() => {
    const at = now();
    const previous = entered.current;
    entered.current = { section, at };
    if (!active || !previous || previous.section === section) return;
    const store = useFlowAbProxyStore.getState();
    void store.recordFocusContinuous({ duration_ms: Math.max(0, Math.round(at - previous.at)), destination: previous.section, at });
    void store.recordContextSwitch({ from: previous.section, to: section, at });
  }, [section, active, now]);

  useEffect(() => {
    if (!active) return;
    let seen = useFlowDeferredStore.getState().items.length;
    return useFlowDeferredStore.subscribe((state) => {
      const count = state.items.length;
      if (count > seen) {
        for (let i = seen; i < count; i++) {
          void useFlowAbProxyStore.getState().recordInterruption({ reason: "deferred_notice", at: now() });
        }
      }
      seen = count;
    });
  }, [active, now]);
}
