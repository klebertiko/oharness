import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axeViolations } from "@/test/axe";
import { useActiveRunStore } from "@/store/activeRunStore";
import { useFlowStore } from "@/store/flowStore";
import { FlowSwitch } from "./FlowSwitch";

function sidecar(initial: boolean, putFails = false) {
  let enabled = initial;
  const fn = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      if (putFails) return { ok: false, status: 500, text: async () => "nope" };
      enabled = JSON.parse(String(init.body)).enabled;
    }
    return { ok: true, status: 200, json: async () => ({ enabled }) };
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("FlowSwitch", () => {
  beforeEach(() => {
    useFlowStore.setState({ enabled: false, hydrated: false, error: null, announce: null });
    useActiveRunStore.setState({ runId: null });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("stays disabled with the unavailable reason when the local engine is down", () => {
    render(<FlowSwitch available={false} />);
    const sw = screen.getByRole("switch") as HTMLButtonElement;
    expect(sw.disabled).toBe(true);
    expect(sw.title).toMatch(/local engine/i);
    expect(sw.getAttribute("aria-label")).toBe("Flow");
  });

  it("hydrates then toggles through PUT /flow/config and announces without moving focus", async () => {
    sidecar(false);
    useFlowStore.setState({ hydrated: true, enabled: false });
    render(<FlowSwitch available />);
    const sw = screen.getByRole("switch") as HTMLButtonElement;
    expect(sw.disabled).toBe(false);
    expect(sw.getAttribute("aria-checked")).toBe("false");

    sw.focus();
    await userEvent.click(sw);
    await waitFor(() => expect(useFlowStore.getState().enabled).toBe(true));
    expect(document.activeElement).toBe(sw);
    expect(screen.getByText(/Flow on/i).closest("[aria-live]")).toBeTruthy();
  });

  it("shows you alone when on with no active run, and you and 1 run when a run is live", async () => {
    useFlowStore.setState({ hydrated: true, enabled: true });
    const { rerender } = render(<FlowSwitch available />);
    expect(screen.getByRole("switch").textContent).toMatch(/you$/i);

    useActiveRunStore.setState({ runId: "run-1" });
    rerender(<FlowSwitch available />);
    expect(screen.getByRole("switch").textContent).toMatch(/you and 1 run/i);
  });

  it("keeps off and surfaces the reason when PUT fails", async () => {
    sidecar(false, true);
    useFlowStore.setState({ hydrated: true, enabled: false });
    render(<FlowSwitch available />);
    await userEvent.click(screen.getByRole("switch"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
  });

  it("has no accessibility violations", async () => {
    useFlowStore.setState({ hydrated: true, enabled: true });
    const { container } = render(<FlowSwitch available />);
    expect(await axeViolations(container)).toEqual([]);
  });
});
