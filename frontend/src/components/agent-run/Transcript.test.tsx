import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Transcript } from "./Transcript";
import { emptyRun, runReducer } from "./runReducer";
import type { RunState, Segment } from "./types";
import { useProviderStore, type Connection } from "@/components/providers/providerStore";
import { useChatProviderStore } from "@/store/chatProviderStore";
import { useActiveRunStore } from "@/store/activeRunStore";
import { useLocaleStore } from "@/i18n/store";
import { axeViolations } from "@/test/axe";

function conn(overrides: Partial<Connection>): Connection {
  return {
    id: "c",
    provider: "anthropic",
    label: "Anthropic",
    residence: "cloud",
    endpoint: "https://api.anthropic.com",
    secret: null,
    health: "live",
    detail: "",
    probes: [],
    facts: [],
    models: [],
    defaultModel: "",
    enabled: true,
    lastProbe: "",
    ...overrides,
  };
}

function seg(overrides: Partial<Segment>): Segment {
  return {
    nodeId: "n",
    type: "agent",
    label: "Node",
    adapter: "claude",
    model: "claude-sonnet-5",
    intrinsic: false,
    state: "done",
    phase: "",
    phaseDetail: "",
    blocks: [],
    ...overrides,
  };
}

const ANTHROPIC = conn({ id: "an", label: "Anthropic" });
const OLLAMA = conn({ id: "ol", label: "Ollama local" });

/**
 * A four-node completed run: one direct-path node with no connection at all,
 * one pinned to the same connection the composer would pick by default, one
 * deliberately pinned elsewhere (the genuine mismatch), and one that errored
 * before finishing. Mirrors a real harness_done-terminated RunState rather
 * than a trivial stub — token/latency values are chosen to avoid
 * floating-point rounding boundaries in the formatters under test.
 */
function makeRun(overrides: Partial<RunState> = {}): RunState {
  const plan: Segment[] = [
    seg({ nodeId: "po", label: "PO", tokens: 1200, latencyMs: 2200, state: "done" }),
    seg({ nodeId: "dev", label: "Dev", tokens: 3400, latencyMs: 5100, state: "done", connectionId: "an" }),
    seg({ nodeId: "qa", label: "QA", tokens: 900, latencyMs: 1300, state: "done", connectionId: "ol" }),
    seg({ nodeId: "sec", label: "Security", tokens: 100, state: "error", error: "boom" }),
  ];
  return {
    ...emptyRun,
    runId: "r1",
    status: "complete",
    startedAt: 1_000,
    endedAt: 10_400,
    plan,
    totals: { tokens: 1200 + 3400 + 900 + 100, nodesRun: 4, elapsedMs: 9_400 },
    ...overrides,
  };
}

describe("Transcript — trajectory breakdown", () => {
  beforeEach(() => {
    useProviderStore.setState({ connections: [ANTHROPIC, OLLAMA] });
    useChatProviderStore.setState({ chosenId: "an" }); // composer's current default
  });

  afterEach(() => {
    cleanup();
    useProviderStore.setState({ connections: [] });
    useChatProviderStore.setState({ chosenId: null });
  });

  it("renders a rollup of real run totals, preferring the backend-measured elapsed over a stale live tick", () => {
    render(<Transcript run={makeRun()} onResolve={() => {}} elapsed={500} />);

    // totals.elapsedMs (9400ms -> "9.4s") must win over the live `elapsed`
    // prop (500ms -> "0.5s") once harness_done has reported a real figure.
    expect(screen.getByText("9.4s")).toBeTruthy();
    expect(screen.queryByText("0.5s")).toBeNull();
    expect(screen.getByText("5.6k")).toBeTruthy(); // fmtTokens(5600)
    expect(screen.getByText("4/4")).toBeTruthy();
  });

  it("shows a live ticking elapsed while the run has not yet reported a backend-measured total", () => {
    const run = makeRun({ status: "running", totals: { tokens: 900, nodesRun: 1, elapsedMs: 0 } });
    render(<Transcript run={run} onResolve={() => {}} elapsed={1_500} />);
    expect(screen.getByText("1.5s")).toBeTruthy();
  });

  it("renders a safe fallback when the backend sends an unknown node type", () => {
    const unknown = seg({
      nodeId: "future-node",
      label: "Future node",
      type: "future-type" as Segment["type"],
    });
    render(<Transcript run={makeRun({ plan: [unknown], totals: { tokens: 0, nodesRun: 1, elapsedMs: 100 } })} onResolve={() => {}} />);

    expect(screen.getAllByText("Future node")).toHaveLength(2);
    expect(screen.getByText(/future-type/)).toBeTruthy();
  });

  /* ── run in progress / finished with real metrics / finished without ───── */
  it("in progress: ticking clock and a 'counting' label — neither estimated nor measured yet", () => {
    const run = makeRun({ status: "running", totals: { tokens: 900, nodesRun: 1, elapsedMs: 0 } });
    render(<Transcript run={run} onResolve={() => {}} elapsed={1_500} />);
    const label = screen.getByText("counting");
    expect(label.getAttribute("title")).toMatch(/still running|in progress/i);
    expect(screen.queryByText(/estimated/i)).toBeNull();
    expect(screen.queryByText(/measured/i)).toBeNull();
    expect(screen.queryByText(/not recorded/i)).toBeNull();
  });

  it("shows whether Laya or the model made the routing decision", () => {
    const { rerender } = render(<Transcript run={makeRun({
      routeDecision: { source: "laya", reason: "confident", engageHarness: false, confidence: 0.97, latencyMs: 9.5 },
    })} onResolve={() => {}} />);
    expect(screen.getByText(/decided by Laya/i)).toBeTruthy();
    expect(screen.getByText(/97% confidence/i)).toBeTruthy();

    rerender(<Transcript run={makeRun({
      routeDecision: { source: "model_fallback", reason: "unavailable", engageHarness: true, confidence: null, latencyMs: null },
    })} onResolve={() => {}} />);
    expect(screen.getByText(/decided by model fallback/i)).toBeTruthy();
    expect(screen.getByText(/Laya unavailable/i)).toBeTruthy();
  });

  it("finished with real metrics: real duration, real tokens labelled measured, never 'estimated'", () => {
    const run = makeRun({ totals: { tokens: 19, nodesRun: 1, elapsedMs: 812, tokensEstimated: false } });
    render(<Transcript run={run} onResolve={() => {}} />);
    expect(screen.getByText("0.8s")).toBeTruthy();
    const label = screen.getByText("tokens measured");
    expect(label.getAttribute("title")).toMatch(/provider|reported/i);
    expect(screen.queryByText(/estimated/i)).toBeNull();
    expect(screen.queryByText(/not recorded/i)).toBeNull();
  });

  it("finished with estimated tokens: that, and only that, carries the 'estimated' label", () => {
    const run = makeRun({ totals: { tokens: 19, nodesRun: 1, elapsedMs: 812, tokensEstimated: true } });
    render(<Transcript run={run} onResolve={() => {}} />);
    expect(screen.getByText("tokens estimated").getAttribute("title")).toMatch(/estimated from/i);
    expect(screen.queryByText("tokens measured")).toBeNull();
  });

  it("finished without a captured duration: says so — no '—' elapsed, no fabricated 0", () => {
    const run = makeRun({
      plan: [seg({ nodeId: "reply", label: "Nilo", tokens: 19, latencyMs: undefined, tokensEstimated: false })],
      totals: { tokens: 19, nodesRun: 1, elapsedMs: 0, tokensEstimated: false },
    });
    render(<Transcript run={run} onResolve={() => {}} />);
    const note = screen.getByText("not recorded");
    expect(note.closest("[title]")?.getAttribute("title")).toMatch(/duration/i);
    expect(screen.queryByText("elapsed")).toBeNull(); // no "— elapsed" for a run that finished
    expect(screen.queryByText("0.0s")).toBeNull();
    expect(screen.queryByText("0ms")).toBeNull();
    // Tokens are still real, and the node row's missing latency is not a 0ms either.
    expect(screen.getByText("tokens measured")).toBeTruthy();
    const row = within(screen.getByRole("table")).getByText("Nilo").closest("tr")!;
    expect(within(row).getByText("19")).toBeTruthy();
    expect(within(row).getAllByText("—").length).toBeGreaterThan(0);
  });

  it("finished by a log that predates token provenance: unconfirmed, not claimed as estimated", () => {
    const run = makeRun({ totals: { tokens: 19, nodesRun: 1, elapsedMs: 812 } });
    render(<Transcript run={run} onResolve={() => {}} />);
    expect(screen.getByText("tokens unconfirmed")).toBeTruthy();
    expect(screen.queryByText(/estimated/i)).toBeNull();
  });

  it("marks an estimated node's own token cell as approximate", () => {
    const run = makeRun({
      plan: [seg({ nodeId: "a", label: "Alpha", tokens: 42, latencyMs: 300, tokensEstimated: true })],
      totals: { tokens: 42, nodesRun: 1, elapsedMs: 300, tokensEstimated: true },
    });
    render(<Transcript run={run} onResolve={() => {}} />);
    const row = within(screen.getByRole("table")).getByText("Alpha").closest("tr")!;
    expect(within(row).getByText("~42").getAttribute("title")).toMatch(/estimated/i);
  });

  it("flips the label from counting to measured when harness_done arrives mid-view", () => {
    const running = makeRun({ status: "running", totals: { tokens: 900, nodesRun: 1, elapsedMs: 0 } });
    const { rerender } = render(<Transcript run={running} onResolve={() => {}} elapsed={1_500} />);
    expect(screen.getByText("counting")).toBeTruthy();
    rerender(<Transcript run={makeRun({ totals: { tokens: 900, nodesRun: 1, elapsedMs: 4000, tokensEstimated: false } })} onResolve={() => {}} elapsed={1_500} />);
    expect(screen.getByText("tokens measured")).toBeTruthy();
    expect(screen.queryByText("counting")).toBeNull();
  });

  it("gives each completed node its own legible latency + token row, not just the aggregate", () => {
    render(<Transcript run={makeRun()} onResolve={() => {}} elapsed={500} />);
    const table = screen.getByRole("table");

    const poRow = within(table).getByText("PO").closest("tr")!;
    const devRow = within(table).getByText("Dev").closest("tr")!;
    const qaRow = within(table).getByText("QA").closest("tr")!;

    expect(within(poRow).getByText("2.20s")).toBeTruthy();
    expect(within(poRow).getByText("1.2k")).toBeTruthy();

    expect(within(devRow).getByText("5.10s")).toBeTruthy();
    expect(within(devRow).getByText("3.4k")).toBeTruthy();

    expect(within(qaRow).getByText("1.30s")).toBeTruthy();
    expect(within(qaRow).getByText("900")).toBeTruthy();
  });

  it("shows an honest placeholder, not a fabricated latency, for a node that errored before finishing", () => {
    render(<Transcript run={makeRun()} onResolve={() => {}} elapsed={500} />);
    const table = screen.getByRole("table");
    const secRow = within(table).getByText("Security").closest("tr")!;

    expect(within(secRow).getAllByText("—").length).toBeGreaterThan(0);
    expect(within(secRow).getByText("100")).toBeTruthy(); // tokens were still real
  });

  it("shows cost, input, output and TTFT columns when measured, and — / subscription when not", () => {
    const run = makeRun({
      plan: [
        seg({
          nodeId: "metered",
          label: "Metered",
          tokens: 120,
          latencyMs: 900,
          tokensEstimated: false,
          costUsd: 0.042,
          inputTokens: 100,
          outputTokens: 20,
          firstTokenMs: 240,
          billing: "metered",
        }),
        seg({
          nodeId: "seat",
          label: "Seat",
          tokens: 40,
          latencyMs: 500,
          tokensEstimated: false,
          inputTokens: 30,
          outputTokens: 10,
          billing: "subscription",
        }),
        seg({
          nodeId: "guess",
          label: "Guess",
          tokens: 12,
          latencyMs: 300,
          tokensEstimated: true,
        }),
      ],
      totals: { tokens: 172, nodesRun: 3, elapsedMs: 1700, tokensEstimated: false },
    });
    render(<Transcript run={run} onResolve={() => {}} />);
    const table = screen.getByRole("table");
    expect(within(table).getByText("Cost")).toBeTruthy();
    expect(within(table).getByText("In")).toBeTruthy();
    expect(within(table).getByText("Out")).toBeTruthy();
    expect(within(table).getByText("TTFT")).toBeTruthy();

    const metered = within(table).getByText("Metered").closest("tr")!;
    expect(within(metered).getByText(/\$0\.04/)).toBeTruthy();
    expect(within(metered).getByText("100")).toBeTruthy();
    expect(within(metered).getByText("20")).toBeTruthy();
    expect(within(metered).getByText("240ms")).toBeTruthy();

    const seat = within(table).getByText("Seat").closest("tr")!;
    expect(within(seat).getByText("subscription", { exact: false })).toBeTruthy();
    expect(within(seat).queryByText(/\$/)).toBeNull();
    expect(within(seat).getByText("30")).toBeTruthy();
    expect(within(seat).getByText("10")).toBeTruthy();

    const guess = within(table).getByText("Guess").closest("tr")!;
    expect(within(guess).getByText("~12")).toBeTruthy();
    // Estimated totals never invent an in/out split or a cost.
    expect(within(guess).getAllByText("—").length).toBeGreaterThanOrEqual(3);

    expect(screen.getAllByText("240ms").length).toBeGreaterThanOrEqual(1); // turn TTFT from first measured node
    expect(screen.getByText("tok/s")).toBeTruthy();
  });

  it("has no axe violations on the node breakdown with the new metric columns", async () => {
    const run = makeRun({
      plan: [
        seg({
          nodeId: "a",
          label: "Alpha",
          tokens: 42,
          latencyMs: 300,
          tokensEstimated: false,
          costUsd: 0.01,
          inputTokens: 30,
          outputTokens: 12,
          firstTokenMs: 80,
          billing: "metered",
        }),
      ],
      totals: { tokens: 42, nodesRun: 1, elapsedMs: 300, tokensEstimated: false },
    });
    const { container } = render(<Transcript run={run} onResolve={() => {}} />);
    expect(await axeViolations(container)).toEqual([]);
  });

  it("badges only the node whose pinned connection genuinely differs from the composer's current default", () => {
    render(<Transcript run={makeRun()} onResolve={() => {}} elapsed={500} />);
    const table = screen.getByRole("table");

    const qaRow = within(table).getByText("QA").closest("tr")!;
    expect(within(qaRow).getByText(/pinned/i)).toBeTruthy();
    expect(within(qaRow).getByText(/Ollama local/)).toBeTruthy();

    // Same connection as the default: no badge.
    const devRow = within(table).getByText("Dev").closest("tr")!;
    expect(within(devRow).queryByText(/pinned/i)).toBeNull();

    // No connectionId at all (the harness-off direct path): no badge.
    const poRow = within(table).getByText("PO").closest("tr")!;
    expect(within(poRow).queryByText(/pinned/i)).toBeNull();

    // Errored, no connectionId either: no badge.
    const secRow = within(table).getByText("Security").closest("tr")!;
    expect(within(secRow).queryByText(/pinned/i)).toBeNull();
  });

  it("never badges a pin when the composer itself has no resolvable default to compare against", () => {
    useProviderStore.setState({ connections: [] });
    useChatProviderStore.setState({ chosenId: null });

    render(<Transcript run={makeRun()} onResolve={() => {}} elapsed={500} />);
    const table = screen.getByRole("table");

    // QA is pinned to "ol", which is real, but there is nothing honest to
    // call "the default" right now — flagging every pin against nothing
    // configured would be noise, not signal.
    const qaRow = within(table).getByText("QA").closest("tr")!;
    expect(within(qaRow).queryByText(/pinned/i)).toBeNull();
  });

  it("shows a failover indicator, visually distinct from the pinned badge, on a node AC#4 fired for", () => {
    // engine.py only attaches `failover` once an earlier providerIds entry
    // was tried and rejected (AC#4) — QA here served on "ol" only after "an"
    // was tried and rejected first, never a plain pin. Composer default is
    // also "ol" here so the two badges' conditions are isolated: this
    // asserts failover renders on its own vocabulary, not layered under a
    // pinned-mismatch badge that would fire for an unrelated reason.
    useChatProviderStore.setState({ chosenId: "ol" });
    const run = makeRun({
      plan: [
        seg({ nodeId: "po", label: "PO", tokens: 1200, latencyMs: 2200, state: "done" }),
        seg({
          nodeId: "qa",
          label: "QA",
          tokens: 900,
          latencyMs: 1300,
          state: "done",
          connectionId: "ol",
          failover: { attempts: [{ connectionId: "an", reason: "Provider execution failed." }] },
        }),
      ],
    });
    render(<Transcript run={run} onResolve={() => {}} elapsed={500} />);
    const table = screen.getByRole("table");
    const qaRow = within(table).getByText("QA").closest("tr")!;

    const failoverBadge = within(qaRow).getByText(/failover/i);
    expect(failoverBadge).toBeTruthy();
    // Distinct from the pinned badge's own vocabulary, not just adjacent to it.
    expect(within(qaRow).queryByText(/^pinned:/i)).toBeNull();
    // Hover/tooltip discloses which connection was tried and rejected first.
    const badgeEl = failoverBadge.closest("[title]") ?? failoverBadge;
    expect(badgeEl.getAttribute("title")).toMatch(/anthropic/i);
    expect(badgeEl.getAttribute("title")).toMatch(/provider execution failed/i);
  });

  it("never shows a failover indicator on a node with a plain pin (no failover key at all)", () => {
    render(<Transcript run={makeRun()} onResolve={() => {}} elapsed={500} />);
    const table = screen.getByRole("table");
    const devRow = within(table).getByText("Dev").closest("tr")!; // plain connectionId, no failover
    expect(within(devRow).queryByText(/failover/i)).toBeNull();
  });

  it("renders no rollup at all for a run that has not started — no fabricated zeros", () => {
    render(<Transcript run={emptyRun} onResolve={() => {}} elapsed={0} />);
    expect(screen.queryByText("elapsed")).toBeNull();
    expect(screen.queryByText("tok")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  // SEC gate 2026-09-24 (gates/sec-fe-2026-09-24.md, P2-FE-1): a replayed
  // historical run's approval card used to always read the *global* active
  // run id, not the id of the run it was actually drawing — so approving a
  // pending tool call on a stale, replayed card could silently resume a
  // completely different, currently-live run's HITL gate.
  describe("approval card runId — never controls a run other than the one shown", () => {
    afterEach(() => useActiveRunStore.getState().setRunId(null));

    it("disables the approve/reject buttons when this Transcript's run is not the active one", () => {
      useActiveRunStore.getState().setRunId("some-other-live-run");
      const run = makeRun({
        runId: "historical-run",
        plan: [seg({ nodeId: "n", state: "done", blocks: [{ kind: "tool", call: {
          callId: "c1", name: "exec", args: "{}", argv: ["npm", "run", "test"],
          approval: { reason: "exec", risk: "normal", riskHints: [] },
        } }] })],
      });
      render(<Transcript run={run} onResolve={() => {}} />);
      const approve = screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement;
      expect(approve.disabled).toBe(true);
    });

    it("enables the approve/reject buttons when this Transcript's run is genuinely the active one", () => {
      useActiveRunStore.getState().setRunId("live-run");
      const run = makeRun({
        runId: "live-run",
        plan: [seg({ nodeId: "n", state: "done", blocks: [{ kind: "tool", call: {
          callId: "c1", name: "exec", args: "{}", argv: ["npm", "run", "test"],
          approval: { reason: "exec", risk: "normal", riskHints: [] },
        } }] })],
      });
      render(<Transcript run={run} onResolve={() => {}} />);
      const approve = screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement;
      expect(approve.disabled).toBe(false);
    });
  });
});

function replay(events: [string, Record<string, unknown>][]) {
  return events.reduce((state, [event, data]) => runReducer(state, { type: "sse", event, data }), emptyRun);
}

const FALLBACK = "claude CLI not found on PATH; falling back to API. Install the CLI or switch the runtime preference to API.";

/** The shapes engine.py and routers/execution.py already emit, replayed through the reducer. */
function warnedRun() {
  return replay([
    ["budget_warning", { spentUsd: 0.9, limitUsd: 1, pct: 0.9 }],
    ["run_start", {
      run_id: "r1", mode: "live", step: false, unreachable: [],
      order: [
        { node_id: "writer", type: "agent", label: "Writer", adapter: "claude", model: "" },
        { node_id: "gate", type: "gate", label: "Gate", adapter: "", model: "" },
        { node_id: "other", type: "agent", label: "Other", adapter: "claude", model: "" },
      ],
    }],
    ["runtime_selected", { kind: "api", name: "claude", reason: FALLBACK, code: "cli_not_found" }],
    ["node_start", { node_id: "writer" }],
    ["node_token_warning", { node_id: "writer", tokens: 820, limit: 1000, pct: 0.82 }],
    ["node_done", { node_id: "writer", tokens: 820, output: "draft", latency_ms: 10 }],
    ["node_start", { node_id: "gate" }],
    ["node_done", { node_id: "gate", tokens: 0, output: "FAIL", latency_ms: 4 }],
    ["gate_retry", { node_id: "gate", attempt: 2, cap: 3, target: "writer" }],
    ["node_skipped", { node_id: "other", reason: "no matching condition", code: "no_matching_condition" }],
  ]);
}

describe("Transcript — warnings, retries and skip reasons", () => {
  afterEach(() => {
    cleanup();
    useLocaleStore.setState({ locale: "en" });
  });

  function chip(name: RegExp | string) {
    const el = screen.getByText(name);
    expect(el.querySelector("[aria-hidden]"), `${el.textContent} has a word, and its marker is not the meaning`).toBeTruthy();
    expect((el.textContent ?? "").replace(/\s+/g, " ").trim().length).toBeGreaterThan(0);
    return el;
  }

  it("shows retries, limit warnings, the runtime and the skip reason as words", () => {
    render(<Transcript run={warnedRun()} onResolve={() => {}} />);
    expect(chip(/API · claude — CLI not found, using the API/).textContent).not.toMatch(/#[0-9a-f]{3}/i);
    const budget = chip(/Budget 90%/);
    expect(budget.textContent).toMatch(/\$0\.90/);
    expect(budget.textContent).toMatch(/\$1\.00/);
    expect(chip(/Token limit 82% · 820 of 1,000/)).toBeTruthy();
    expect(chip(/Retry 2\/3 · back to Writer/)).toBeTruthy();
    expect(chip(/Skipped · no matching condition/)).toBeTruthy();
  });

  it("uses the pt-BR catalog for the same chips", () => {
    useLocaleStore.setState({ locale: "pt-BR" });
    render(<Transcript run={warnedRun()} onResolve={() => {}} />);
    expect(screen.getByText(/API · claude — CLI ausente, esta execução usa a API/)).toBeTruthy();
    expect(screen.getByText(/Orçamento 90%/).textContent).toMatch(/0,90/);
    expect(screen.getByText(/Limite de tokens 82% · 820 de 1\.000/)).toBeTruthy();
    expect(screen.getByText(/Tentativa 2\/3 · voltou para Writer/)).toBeTruthy();
    expect(screen.getByText(/Pulado · nenhuma condição correspondente/)).toBeTruthy();
  });

  it("names a CLI that was found, and does not invent a fallback", () => {
    const run = replay([
      ["run_start", { run_id: "r", mode: "live", order: [{ node_id: "a", type: "agent", label: "A" }], unreachable: [] }],
      ["runtime_selected", { kind: "cli", name: "codex", reason: "", code: "" }],
    ]);
    render(<Transcript run={run} onResolve={() => {}} />);
    expect(screen.getByText("CLI · codex")).toBeTruthy();
    expect(screen.queryByText(/not found|ausente/i)).toBeNull();
  });

  it("uses the generic runtime copy when code is missing or unknown — never the raw reason", () => {
    const run = replay([
      ["runtime_selected", { kind: "api", name: "claude", reason: "operator asked for the API CANARY-reason" }],
    ]);
    render(<Transcript run={run} onResolve={() => {}} />);
    expect(screen.getByText("API · claude — preferred runtime unavailable")).toBeTruthy();
    expect(document.body.textContent).not.toContain("CANARY-reason");
  });

  it("uses the generic skip copy when code is unknown — never the raw reason", () => {
    const run = replay([
      ["run_start", {
        run_id: "r",
        mode: "live",
        order: [{ node_id: "other", type: "agent", label: "Other" }],
        unreachable: [],
      }],
      ["node_skipped", { node_id: "other", reason: "weird backend prose CANARY-skip", code: "future_code" }],
    ]);
    render(<Transcript run={run} onResolve={() => {}} />);
    expect(screen.getByText(/Skipped · this branch was not taken/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("CANARY-skip");
  });

  it("does not invent a skip chip for a pending node the run simply never reached", () => {
    const run = replay([
      ["run_start", { run_id: "r", order: [{ node_id: "a", type: "agent", label: "A" }], unreachable: [] }],
      ["harness_done", { status: "complete", total_tokens: 0, nodes_run: 0, elapsed_ms: 1 }],
    ]);
    render(<Transcript run={run} onResolve={() => {}} />);
    expect(screen.queryByText(/^Skipped/)).toBeNull();
    expect(screen.queryByText(/^Pulado/)).toBeNull();
  });

  it("has no axe violations on the warning chips", async () => {
    const { container } = render(<Transcript run={warnedRun()} onResolve={() => {}} />);
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe("a provider failure in the run view", () => {
  afterEach(cleanup);
  it("reads the catalog row a real node_error carried, not the error string", () => {
    useLocaleStore.setState({ locale: "en" });
    useProviderStore.setState({ connections: [] });
    let run = runReducer(emptyRun, { type: "reset", mode: "live", step: false });
    run = runReducer(run, { type: "sse", event: "run_start", data: { run_id: "pf", order: [{ node_id: "dev", type: "agent", label: "Dev" }] } });
    run = runReducer(run, { type: "sse", event: "node_start", data: { node_id: "dev" } });
    run = runReducer(run, { type: "sse", event: "node_error", data: { node_id: "dev", provider_failure: "timeout", error: "CANARY-run-text" } });
    render(<Transcript run={run} onResolve={() => undefined} />);
    expect(screen.getByText("The answer did not arrive in time")).toBeTruthy();
    expect(screen.getByText("The connection took too long")).toBeTruthy();
    expect(screen.getByText("Try again")).toBeTruthy();
    expect(document.body.textContent).not.toContain("CANARY");
  });
});
