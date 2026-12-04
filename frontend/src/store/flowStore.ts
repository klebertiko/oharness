"use client";

import { create } from "zustand";
import { flowApi } from "@/lib/flowApi";

/**
 * Shared Flow switch (ADR 0066). Off until the sidecar says otherwise.
 * GET/PUT /flow/config is the source of truth; UI never invents on/off.
 */
export interface FlowState {
  enabled: boolean;
  /** True after the first GET (ok or failed) so the switch can leave its loading pose. */
  hydrated: boolean;
  /** Last failure text; cleared on the next successful read or write. */
  error: string | null;
  /** Latest announce for aria-live; null when nothing new to say. */
  announce: "on" | "off" | null;
  hydrate: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<void>;
  toggle: () => Promise<void>;
  clearAnnounce: () => void;
}

function reason(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return "unreachable";
}

export const useFlowStore = create<FlowState>((set, get) => ({
  enabled: false,
  hydrated: false,
  error: null,
  announce: null,

  hydrate: async () => {
    try {
      const cfg = await flowApi.get();
      set({ enabled: cfg.enabled, hydrated: true, error: null });
    } catch (err) {
      set({ enabled: false, hydrated: true, error: reason(err) });
    }
  },

  setEnabled: async (enabled) => {
    const previous = get().enabled;
    try {
      const cfg = await flowApi.set(enabled);
      set({
        enabled: cfg.enabled,
        hydrated: true,
        error: null,
        announce: cfg.enabled ? "on" : "off",
      });
    } catch (err) {
      // Keep prior state; show why. Stay off when the turn-on failed.
      set({
        enabled: enabled ? false : previous,
        error: reason(err),
        announce: null,
      });
    }
  },

  toggle: async () => {
    await get().setEnabled(!get().enabled);
  },

  clearAnnounce: () => set({ announce: null }),
}));
