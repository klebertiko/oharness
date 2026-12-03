import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { axeViolations } from "@/test/axe";
import { useFlowStore } from "@/store/flowStore";
import { useLocaleStore } from "@/i18n/store";
import { emptyRun } from "./runReducer";
import { Transcript } from "./Transcript";
import type { RunState, Segment } from "./types";

function seg(overrides: Partial<Segment> = {}): Segment {
  return {
    nodeId: "PO",
    type: "agent",
    label: "PO",
    adapter: "mock",
    model: "",
    intrinsic: false,
    state: "running",
    phase: "",
    phaseDetail: "",
    blocks: [{ kind: "reason", text: "Considering the next step." }],
    ...overrides,
  };
}

function makeRun(overrides: Partial<RunState> = {}): RunState {
  return {
    ...emptyRun,
    runId: "r-flow",
    status: "running",
    startedAt: 1_000,
    plan: [seg()],
    totals: { tokens: 0, nodesRun: 0, elapsedMs: 0 },
    ...overrides,
  };
}

describe("Transcript · Flow marks and collapsed reason (S7)", () => {
  beforeEach(() => {
    useLocaleStore.setState({ locale: "en" });
    useFlowStore.setState({ enabled: false, hydrated: true, error: null, announce: null });
  });

  afterEach(() => {
    cleanup();
    useFlowStore.setState({ enabled: false, hydrated: false, error: null, announce: null });
  });

  it("shows flow_mode on/off marks and layers from the journal", () => {
    render(
      <Transcript
        run={makeRun({
          status: "complete",
          endedAt: 2_000,
          plan: [seg({ state: "done" })],
          flowModes: [
            { on: true, epoch: 1, layers: ["A", "B"], paraphrase: 0, version: "v1" },
            { on: false, epoch: 2, layers: [], paraphrase: null, version: "v1" },
          ],
        })}
        onResolve={() => {}}
      />,
    );
    expect(screen.getByText(/Flow on for this call/i)).toBeTruthy();
    expect(screen.getByText(/layers A · B/i)).toBeTruthy();
    expect(screen.getByText(/Flow off for this call/i)).toBeTruthy();
  });

  it("shows flow_advice as labelled evidence", () => {
    render(
      <Transcript
        run={makeRun({
          flowAdvice: [
            {
              nodeId: "PO",
              action: "continue",
              reason: "no signal",
              takesStep: false,
              authority: "flow",
            },
          ],
        })}
        onResolve={() => {}}
      />,
    );
    expect(screen.getByText(/Flow advice/i)).toBeTruthy();
    expect(screen.getByText(/continue/i)).toBeTruthy();
    expect(screen.getByText(/no signal/i)).toBeTruthy();
  });

  it("under Flow keeps node_reason collapsed until opened by click or keyboard", async () => {
    useFlowStore.setState({ enabled: true, hydrated: true, error: null, announce: null });
    render(<Transcript run={makeRun()} onResolve={() => {}} />);
    expect(screen.queryByText("Considering the next step.")).toBeNull();
    const toggle = screen.getByRole("button", { name: /Reasoning/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Considering the next step.")).toBeTruthy();
  });

  it("opens legacy runs with no flow_mode without crashing", () => {
    render(
      <Transcript
        run={makeRun({
          status: "complete",
          endedAt: 2_000,
          plan: [seg({ state: "done", blocks: [{ kind: "text", text: "Done." }] })],
          flowModes: [],
          flowAdvice: [],
        })}
        onResolve={() => {}}
      />,
    );
    expect(screen.getByText("Done.")).toBeTruthy();
    expect(screen.queryByText(/Flow on for this call/i)).toBeNull();
  });

  it("has no axe violations with Flow marks and collapsed reason", async () => {
    useFlowStore.setState({ enabled: true, hydrated: true, error: null, announce: null });
    const { container } = render(
      <Transcript
        run={makeRun({
          flowModes: [{ on: true, epoch: 1, layers: ["A"], paraphrase: 0, version: "v1" }],
          flowAdvice: [
            { nodeId: "PO", action: "close", reason: "goal met", takesStep: false, authority: "flow" },
          ],
        })}
        onResolve={() => {}}
      />,
    );
    expect(await axeViolations(container)).toEqual([]);
  });

  it("renders Flow marks in pt-BR", () => {
    useLocaleStore.setState({ locale: "pt-BR" });
    render(
      <Transcript
        run={makeRun({
          flowModes: [{ on: true, epoch: 1, layers: ["A"], paraphrase: 0, version: "v1" }],
          flowAdvice: [
            { nodeId: "PO", action: "continue", reason: "ok", takesStep: false, authority: "flow" },
          ],
        })}
        onResolve={() => {}}
      />,
    );
    expect(screen.getByText(/Flow ligado nesta chamada/i)).toBeTruthy();
    expect(screen.getByText(/Conselho do Flow/i)).toBeTruthy();
  });
});
