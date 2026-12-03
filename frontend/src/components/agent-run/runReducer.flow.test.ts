import { describe, expect, it } from "vitest";
import { emptyRun, runReducer } from "./runReducer";

/**
 * S7 (#364): flow_mode and flow_advice land in RunState for transcript /
 * history. node_reason is never filtered — the log keeps every chunk.
 */
describe("runReducer · flow_mode / flow_advice (S7)", () => {
  it("records flow_mode off once so old runs without marks still open cleanly", () => {
    const state = runReducer(emptyRun, {
      type: "sse",
      event: "flow_mode",
      data: { on: false, epoch: 0, layers: [], paraphrase: null, version: "v1" },
    });
    expect(state.flowModes).toEqual([
      { on: false, epoch: 0, layers: [], paraphrase: null, version: "v1" },
    ]);
  });

  it("appends each flow_mode change with layers and paraphrase", () => {
    let state = runReducer(emptyRun, {
      type: "sse",
      event: "flow_mode",
      data: { on: true, epoch: 2, layers: ["A", "B"], paraphrase: 1, version: "v1" },
    });
    state = runReducer(state, {
      type: "sse",
      event: "flow_mode",
      data: { on: false, epoch: 3, layers: [], paraphrase: null, version: "v1" },
    });
    expect(state.flowModes).toHaveLength(2);
    expect(state.flowModes[0]).toEqual({
      on: true,
      epoch: 2,
      layers: ["A", "B"],
      paraphrase: 1,
      version: "v1",
    });
    expect(state.flowModes[1].on).toBe(false);
  });

  it("keeps flow_advice as evidence without changing status or plan", () => {
    const before = runReducer(emptyRun, {
      type: "sse",
      event: "run_start",
      data: {
        run_id: "r1",
        mode: "live",
        step: false,
        order: [{ node_id: "PO", type: "agent", label: "PO", adapter: "mock", model: "" }],
        unreachable: [],
      },
    });
    const state = runReducer(before, {
      type: "sse",
      event: "flow_advice",
      data: {
        node_id: "PO",
        action: "continue",
        reason: "no signal",
        takes_step: false,
        authority: "flow",
        facts: { stop: false, unsafe: false, goal_met: false, repeated: true },
      },
    });
    expect(state.status).toBe(before.status);
    expect(state.plan).toEqual(before.plan);
    expect(state.flowAdvice).toEqual([
      {
        nodeId: "PO",
        action: "continue",
        reason: "no signal",
        takesStep: false,
        authority: "flow",
        facts: { stop: false, unsafe: false, goal_met: false, repeated: true },
      },
    ]);
  });

  it("still appends every node_reason chunk when Flow marks are present", () => {
    let state = runReducer(emptyRun, {
      type: "sse",
      event: "run_start",
      data: {
        run_id: "r1",
        mode: "live",
        step: false,
        order: [{ node_id: "PO", type: "agent", label: "PO", adapter: "mock", model: "" }],
        unreachable: [],
      },
    });
    state = runReducer(state, {
      type: "sse",
      event: "flow_mode",
      data: { on: true, epoch: 1, layers: ["A"], paraphrase: 0, version: "v1" },
    });
    state = runReducer(state, {
      type: "sse",
      event: "node_start",
      data: { node_id: "PO", adapter: "mock", model: "" },
    });
    state = runReducer(state, {
      type: "sse",
      event: "node_reason",
      data: { node_id: "PO", chunk: "first " },
    });
    state = runReducer(state, {
      type: "sse",
      event: "node_reason",
      data: { node_id: "PO", chunk: "second" },
    });
    const reason = state.plan[0].blocks.find((b) => b.kind === "reason");
    expect(reason).toEqual({ kind: "reason", text: "first second" });
    expect(state.flowModes[0].on).toBe(true);
  });

  it("leaves flowModes empty when a run never emitted flow_mode (legacy)", () => {
    const state = runReducer(emptyRun, {
      type: "sse",
      event: "run_start",
      data: {
        run_id: "legacy",
        mode: "live",
        step: false,
        order: [{ node_id: "n1", type: "agent", label: "n1", adapter: "mock", model: "" }],
        unreachable: [],
      },
    });
    expect(state.flowModes).toEqual([]);
    expect(state.flowAdvice).toEqual([]);
  });
});
