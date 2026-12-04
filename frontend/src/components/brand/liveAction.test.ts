import { describe, expect, it } from "vitest";
import type { Segment } from "@/components/agent-run/types";
import { liveActionParts } from "./liveAction";

function seg(over: Partial<Segment> = {}): Segment {
  return {
    nodeId: "n",
    type: "agent",
    label: "Writer",
    adapter: "a",
    model: "m",
    intrinsic: false,
    state: "running",
    phase: "",
    phaseDetail: "",
    blocks: [],
    ...over,
  };
}

describe("liveActionParts", () => {
  it("returns nothing when there is no current segment", () => {
    expect(liveActionParts(undefined, 1_000)).toEqual({});
  });

  it("omits empty phase and phaseDetail instead of inventing placeholders", () => {
    expect(liveActionParts(seg({ label: "PO", phase: "", phaseDetail: "" }), 1_000)).toEqual({
      node: "PO",
    });
  });

  it("includes phase, phaseDetail and the in-flight tool only when present", () => {
    const parts = liveActionParts(
      seg({
        label: "Dev",
        phase: "tool",
        phaseDetail: "running checks",
        startedAt: 900,
        blocks: [
          { kind: "tool", call: { callId: "c0", name: "read", args: "{}", ok: true, result: "x" } },
          { kind: "tool", call: { callId: "c1", name: "exec", args: "{}" } },
        ],
      }),
      1_400,
    );
    expect(parts).toEqual({
      node: "Dev",
      phase: "tool",
      phaseDetail: "running checks",
      tool: "exec",
      stepElapsedMs: 500,
    });
  });

  it("does not invent stepElapsed when startedAt was never captured", () => {
    expect(liveActionParts(seg({ startedAt: undefined }), 5_000).stepElapsedMs).toBeUndefined();
  });
});
