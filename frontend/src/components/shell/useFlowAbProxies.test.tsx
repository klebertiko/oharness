import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const postEvent = vi.fn(async (raw: Record<string, unknown>) => raw);
const getSession = vi.fn(async (): Promise<{ active: boolean; session_id: string | null }> => ({ active: false, session_id: null }));

vi.mock("@/lib/flowAbApi", () => ({
  flowAbApi: {
    getSession: () => getSession(),
    startSession: vi.fn(),
    endSession: vi.fn(),
    postEvent: (raw: Record<string, unknown>) => postEvent(raw),
    listEvents: vi.fn(),
    wipe: vi.fn(),
  },
}));

import { FLOW_AB_SESSION_MARKER_KEY, useFlowAbProxyStore } from "@/store/flowAbProxyStore";
import { useFlowDeferredStore } from "@/store/flowDeferredStore";
import type { Destination } from "./routes";
import { useFlowAbProxies } from "./useFlowAbProxies";

async function flush() {
  await new Promise((r) => setTimeout(r, 0));
}

describe("useFlowAbProxies", () => {
  beforeEach(() => {
    postEvent.mockClear();
    getSession.mockClear();
    localStorage.clear();
    useFlowAbProxyStore.setState({ active: false, sessionId: null, hydrated: false, error: null, lastEvent: null });
    useFlowDeferredStore.setState({ items: [], open: false });
  });

  it("records nothing while no A/B session is active", async () => {
    const { rerender } = renderHook(({ s }: { s: Destination }) => useFlowAbProxies(s), { initialProps: { s: "chats" } });
    rerender({ s: "forja" });
    useFlowDeferredStore.getState().defer({ title: "note" });
    await flush();
    expect(postEvent).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("records focus time and the switch, with destinations only", async () => {
    getSession.mockResolvedValueOnce({ active: true, session_id: "abcdef1234" });
    localStorage.setItem(FLOW_AB_SESSION_MARKER_KEY, "1");
    let clock = 1_000;
    const now = () => clock;
    const { rerender } = renderHook(({ s }: { s: Destination }) => useFlowAbProxies(s, now), { initialProps: { s: "chats" } });
    await flush();
    clock = 4_500;
    rerender({ s: "studio" });
    await flush();
    const kinds = postEvent.mock.calls.map(([e]) => e);
    expect(kinds).toContainEqual({ kind: "focus_continuous", at: 4_500, duration_ms: 3_500, destination: "chats" });
    expect(kinds).toContainEqual({ kind: "context_switch", at: 4_500, from: "chats", to: "studio" });
  });

  it("counts each deferred notice as an interruption without its text", async () => {
    getSession.mockResolvedValueOnce({ active: true, session_id: "abcdef1234" });
    localStorage.setItem(FLOW_AB_SESSION_MARKER_KEY, "1");
    renderHook(() => useFlowAbProxies("chats", () => 7));
    await flush();
    useFlowDeferredStore.getState().defer({ title: "private words", body: "more private words" });
    await flush();
    expect(postEvent).toHaveBeenCalledWith({ kind: "interruption", at: 7, reason: "deferred_notice" });
    expect(JSON.stringify(postEvent.mock.calls)).not.toContain("private");
  });
});
