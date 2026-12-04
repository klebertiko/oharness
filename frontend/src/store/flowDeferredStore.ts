"use client";

import { create } from "zustand";

/** Non-blocking notice held while Flow is on; faults never land here. */
export type DeferredTone = "info" | "warn";

export interface DeferredNotice {
  id: number;
  title: string;
  body?: string;
  tone: DeferredTone;
  at: number;
}

export interface FlowDeferredState {
  items: DeferredNotice[];
  open: boolean;
  defer: (input: { title: string; body?: string; tone?: DeferredTone | "fault" }) => void;
  setOpen: (open: boolean) => void;
  clear: () => void;
}

let nextId = 1;

/**
 * Summary of non-blocking notices deferred under Flow (ADR 0066 / S6).
 * Critical tones are refused so errors never wait in the chip.
 */
export const useFlowDeferredStore = create<FlowDeferredState>((set, get) => ({
  items: [],
  open: false,

  defer: (input) => {
    if (input.tone === "fault") return;
    const tone: DeferredTone = input.tone === "warn" ? "warn" : "info";
    const item: DeferredNotice = {
      id: nextId++,
      title: input.title,
      body: input.body,
      tone,
      at: Date.now(),
    };
    set({ items: [...get().items, item] });
  },

  setOpen: (open) => set({ open }),

  clear: () => set({ items: [], open: false }),
}));
