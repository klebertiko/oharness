import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFlowStore } from "./flowStore";

/**
 * S6: Flow UI is presentation-only — toggling the switch must not invent
 * engine events or call execute/run APIs. Only GET/PUT /flow/config.
 */
describe("Flow presentation boundary", () => {
  beforeEach(() => {
    useFlowStore.setState({ enabled: false, hydrated: false, error: null, announce: null });
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("setEnabled only talks to /flow/config, never /execute", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push(`${init?.method ?? "GET"} ${url}`);
        return {
          ok: true,
          json: async () => ({ enabled: true, updated_at: "2026-01-01T00:00:00Z" }),
        };
      }),
    );

    await useFlowStore.getState().setEnabled(true);

    expect(useFlowStore.getState().enabled).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call).toMatch(/\/flow\/config/);
      expect(call).not.toMatch(/\/execute/);
      expect(call).not.toMatch(/\/runs/);
    }
  });
});
