import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axeViolations } from "@/test/axe";
import { useFlowDeferredStore } from "@/store/flowDeferredStore";
import { useFlowStore } from "@/store/flowStore";
import { FlowDeferredNotices } from "./FlowDeferredNotices";

describe("FlowDeferredNotices", () => {
  beforeEach(() => {
    useFlowStore.setState({ enabled: true, hydrated: true, error: null, announce: null });
    useFlowDeferredStore.setState({ items: [], open: false });
  });

  afterEach(() => {
    cleanup();
    useFlowStore.setState({ enabled: false, hydrated: false, error: null, announce: null });
    useFlowDeferredStore.setState({ items: [], open: false });
  });

  it("renders nothing when Flow is off even with deferred items", () => {
    useFlowStore.setState({ enabled: false });
    useFlowDeferredStore.getState().defer({ title: "Saved", tone: "info" });
    const { container } = render(<FlowDeferredNotices />);
    expect(container.childElementCount).toBe(0);
  });

  it("shows a keyboard-reachable chip and opens the list", async () => {
    useFlowDeferredStore.getState().defer({ title: "Queue full", tone: "warn" });
    render(<FlowDeferredNotices />);
    const chip = screen.getByRole("button", { name: /1 notice deferred/i });
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Queue full")).toBeTruthy();
    expect(screen.getByText(/Errors and approval requests never wait here/i)).toBeTruthy();
  });

  it("closes the panel on Escape", async () => {
    useFlowDeferredStore.getState().defer({ title: "A", tone: "info" });
    useFlowDeferredStore.getState().setOpen(true);
    render(<FlowDeferredNotices />);
    expect(screen.getByRole("region")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(useFlowDeferredStore.getState().open).toBe(false);
  });

  it("has no axe violations with the panel open", async () => {
    useFlowDeferredStore.getState().defer({ title: "Hint", body: "Later", tone: "info" });
    useFlowDeferredStore.getState().setOpen(true);
    const { container } = render(<FlowDeferredNotices />);
    expect(await axeViolations(container)).toEqual([]);
  });
});
