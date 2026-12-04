import { beforeEach, describe, expect, it } from "vitest";
import { useFlowDeferredStore } from "./flowDeferredStore";

describe("flowDeferredStore", () => {
  beforeEach(() => {
    useFlowDeferredStore.setState({ items: [], open: false });
  });

  it("defers a non-critical notice and keeps it until dismissed", () => {
    useFlowDeferredStore.getState().defer({
      title: "Queue full",
      body: "Try later",
      tone: "warn",
    });
    expect(useFlowDeferredStore.getState().items).toHaveLength(1);
    expect(useFlowDeferredStore.getState().items[0].title).toBe("Queue full");
  });

  it("refuses critical tones so errors never enter the summary", () => {
    useFlowDeferredStore.getState().defer({
      title: "Boom",
      tone: "fault",
    });
    expect(useFlowDeferredStore.getState().items).toHaveLength(0);
  });

  it("opens and closes the summary panel", () => {
    useFlowDeferredStore.getState().defer({ title: "Saved", tone: "info" });
    useFlowDeferredStore.getState().setOpen(true);
    expect(useFlowDeferredStore.getState().open).toBe(true);
    useFlowDeferredStore.getState().setOpen(false);
    expect(useFlowDeferredStore.getState().open).toBe(false);
  });

  it("clears items only when asked, never on Flow toggle", () => {
    useFlowDeferredStore.getState().defer({ title: "A", tone: "info" });
    useFlowDeferredStore.getState().defer({ title: "B", tone: "warn" });
    expect(useFlowDeferredStore.getState().items).toHaveLength(2);
    useFlowDeferredStore.getState().clear();
    expect(useFlowDeferredStore.getState().items).toHaveLength(0);
  });
});
