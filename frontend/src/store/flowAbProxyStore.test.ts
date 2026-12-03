import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFlowAbProxyStore } from "./flowAbProxyStore";

function stubSidecar(active = false) {
  let sessionActive = active;
  let sessionId: string | null = active ? "sess-1" : null;
  const events: Record<string, unknown>[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    expect(u).toMatch(/127\.0\.0\.1|localhost/);
    expect(u).toContain("/flow/ab/");
    if (u.includes("/session") && (!init?.method || init.method === "GET")) {
      return {
        ok: true,
        json: async () => ({ active: sessionActive, session_id: sessionId }),
      };
    }
    if (u.includes("/session") && init?.method === "POST") {
      sessionActive = true;
      sessionId = "sess-started";
      return { ok: true, json: async () => ({ active: true, session_id: sessionId }) };
    }
    if (u.includes("/session") && init?.method === "DELETE") {
      sessionActive = false;
      sessionId = null;
      return { ok: true, json: async () => ({ active: false, session_id: null }) };
    }
    if (u.includes("/events") && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      expect(body.message).toBeUndefined();
      expect(body.content).toBeUndefined();
      expect(body.prompt).toBeUndefined();
      events.push(body);
      return { ok: true, json: async () => body };
    }
    if (u.includes("/events") && init?.method === "DELETE") {
      events.length = 0;
      sessionActive = false;
      sessionId = null;
      return { ok: true, json: async () => ({ events: [] }) };
    }
    return { ok: true, json: async () => ({ session_id: sessionId, events }) };
  });
  vi.stubGlobal("fetch", fn);
  return { fn, events };
}

describe("flowAbProxyStore", () => {
  beforeEach(() => {
    useFlowAbProxyStore.setState({
      active: false,
      sessionId: null,
      hydrated: false,
      error: null,
      lastEvent: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stays inactive until an A/B session is started", async () => {
    stubSidecar(false);
    await useFlowAbProxyStore.getState().hydrate();
    expect(useFlowAbProxyStore.getState().active).toBe(false);
    await useFlowAbProxyStore.getState().recordContextSwitch({
      from: "chats",
      to: "studio",
      run_id: "r1",
    });
    // Inactive: no POST.
    expect(useFlowAbProxyStore.getState().lastEvent).toBeNull();
  });

  it("records proxies only after startSession and never sends content keys", async () => {
    const { events } = stubSidecar(false);
    await useFlowAbProxyStore.getState().startSession();
    expect(useFlowAbProxyStore.getState().active).toBe(true);
    await useFlowAbProxyStore.getState().recordFocusContinuous({
      duration_ms: 2000,
      destination: "chats",
      run_id: "r1",
      at: 5,
    });
    await useFlowAbProxyStore.getState().recordInterruption({
      reason: "deferred_notice",
      run_id: "r1",
      at: 6,
    });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ kind: "focus_continuous", duration_ms: 2000 });
    expect(JSON.stringify(events)).not.toMatch(/prompt|transcript|"message"/);
  });
});
