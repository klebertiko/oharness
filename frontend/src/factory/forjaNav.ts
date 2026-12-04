"use client";
import { create } from "zustand";

export type ForjaTab = "board" | "inbox" | "runs" | "blueprint" | "metrics" | "improvements" | "setup";

/** Which Forja section is showing; the destination list and the stage share this. */
export const useForjaNav = create<{ tab: ForjaTab; setTab: (tab: ForjaTab) => void }>((set) => ({
  tab: "board",
  setTab: (tab) => set({ tab }),
}));
