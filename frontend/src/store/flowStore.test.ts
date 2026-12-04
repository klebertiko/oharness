import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFlowStore } from "./flowStore";

function sidecar(initial: boolean, putFails = false, getFails = false) {
  let enabled = initial;
  const fn = vi.fn(async (_url: string, init?: RequestInit) => {
    if (getFails && (!init?.method || init.method === "GET")) {
      return { ok: false, status: 500, text: async () => "sidecar down" };
    }
    if (init?.method === "PUT") {
      if (putFails) return { ok: false, status: 500, text: async () => "put refused" };
      enabled = JSON.parse(String(init.body)).enabled;
    }
    return { ok: true, status: 200, json: async () => ({ enabled }) };
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("flowStore", () => {
  beforeEach(() => {
    useFlowStore.setState({ enabled: false, hydrated: false, error: null, announce: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to off and not hydrated", () => {
    expect(useFlowStore.getState().enabled).toBe(false);
    expect(useFlowStore.getState().hydrated).toBe(false);
  });

  it("hydrate loads GET /flow/config", async () => {
    sidecar(true);
    await useFlowStore.getState().hydrate();
    expect(useFlowStore.getState().enabled).toBe(true);
    expect(useFlowStore.getState().hydrated).toBe(true);
    expect(useFlowStore.getState().error).toBeNull();
  });

  it("hydrate stays off and records the reason when the sidecar refuses", async () => {
    sidecar(false, false, true);
    await useFlowStore.getState().hydrate();
    expect(useFlowStore.getState().enabled).toBe(false);
    expect(useFlowStore.getState().hydrated).toBe(true);
    expect(useFlowStore.getState().error).toBe("sidecar down");
  });

  it("setEnabled PUTs and announces on success", async () => {
    sidecar(false);
    await useFlowStore.getState().hydrate();
    await useFlowStore.getState().setEnabled(true);
    expect(useFlowStore.getState().enabled).toBe(true);
    expect(useFlowStore.getState().announce).toBe("on");
    await useFlowStore.getState().setEnabled(false);
    expect(useFlowStore.getState().enabled).toBe(false);
    expect(useFlowStore.getState().announce).toBe("off");
  });

  it("setEnabled keeps off and shows the reason when PUT fails while turning on", async () => {
    sidecar(false, true);
    await useFlowStore.getState().hydrate();
    await useFlowStore.getState().setEnabled(true);
    expect(useFlowStore.getState().enabled).toBe(false);
    expect(useFlowStore.getState().error).toBe("put refused");
  });

  it("toggle flips through setEnabled", async () => {
    sidecar(false);
    await useFlowStore.getState().hydrate();
    await useFlowStore.getState().toggle();
    expect(useFlowStore.getState().enabled).toBe(true);
  });
});
