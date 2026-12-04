import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flowAbApi } from "./flowAbApi";

describe("flowAbApi", () => {
  const calls: { url: string; method: string; body?: string }[] = [];

  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({
          url: String(url),
          method: init?.method ?? "GET",
          body: init?.body ? String(init.body) : undefined,
        });
        if (String(url).endsWith("/flow/ab/session") && (!init?.method || init.method === "GET")) {
          return { ok: true, json: async () => ({ active: false, session_id: null }) };
        }
        if (String(url).endsWith("/flow/ab/session") && init?.method === "POST") {
          return {
            ok: true,
            json: async () => ({ active: true, session_id: "abc12345deadbeef" }),
          };
        }
        if (String(url).endsWith("/flow/ab/events") && init?.method === "POST") {
          return { ok: true, json: async () => JSON.parse(String(init.body)) };
        }
        if (String(url).endsWith("/flow/ab/events") && (!init?.method || init.method === "GET")) {
          return { ok: true, json: async () => ({ session_id: null, events: [] }) };
        }
        return { ok: true, json: async () => ({ events: [] }) };
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("talks only to local /flow/ab/* paths", async () => {
    await flowAbApi.getSession();
    await flowAbApi.startSession();
    await flowAbApi.postEvent({
      kind: "interruption",
      at: 1,
      reason: "operator_stop",
      run_id: "r1",
    });
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost)/);
      expect(c.url).toContain("/flow/ab/");
      expect(c.url).not.toMatch(/example\.com|openai|anthropic|api\.github/);
    }
  });

  it("never posts conversation content fields", async () => {
    await expect(
      flowAbApi.postEvent({
        kind: "context_switch",
        at: 1,
        from: "chats",
        to: "studio",
        message: "do not send",
      }),
    ).rejects.toThrow(/content|forbidden/i);
    expect(calls.filter((c) => c.method === "POST" && c.url.includes("/events"))).toHaveLength(0);
  });
});
