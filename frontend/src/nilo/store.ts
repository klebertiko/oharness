import { create } from "zustand";
import { memoryApi, type MemoryItem, type MemoryKind, UNAVAILABLE } from "./api";

type MemoryState = {
  items: MemoryItem[];
  /** The sidecar's refusal code for the last write, shown on the screen. */
  error: string | null;
  load: () => Promise<void>;
  /** True when the item was kept. */
  add: (kind: MemoryKind, text: string) => Promise<boolean>;
  save: (id: string, text: string) => Promise<void>;
  pin: (id: string, pinned: boolean) => Promise<void>;
  forget: (id: string) => Promise<void>;
  forgetAll: (confirm: string) => Promise<void>;
};

const codeOf = (error: unknown) => (error instanceof Error ? error.message : UNAVAILABLE);

export const useMemoryStore = create<MemoryState>((set, get) => {
  /** Run one write; a refusal stays on screen instead of vanishing as a rejected promise. */
  const attempt = async (write: () => Promise<unknown>): Promise<boolean> => {
    try {
      await write();
      set({ error: null });
      return true;
    } catch (error) {
      set({ error: codeOf(error) });
      return false;
    }
  };
  return {
    items: [],
    error: null,
    load: async () => {
      try {
        set({ items: await memoryApi.list(), error: null });
      } catch (error) {
        set({ error: codeOf(error) });
      }
    },
    add: async (kind, text) => {
      const kept = await attempt(() => memoryApi.create({ kind, text }));
      if (kept) await get().load();
      return kept;
    },
    save: async (id, text) => {
      if (await attempt(() => memoryApi.update(id, { text }))) await get().load();
    },
    pin: async (id, pinned) => {
      if (await attempt(() => memoryApi.update(id, { pinned }))) await get().load();
    },
    forget: async (id) => {
      if (await attempt(() => memoryApi.forget(id))) set({ items: get().items.filter((item) => item.id !== id) });
    },
    forgetAll: async (confirm) => {
      if (await attempt(() => memoryApi.forgetAll(confirm))) set({ items: [] });
    },
  };
});
