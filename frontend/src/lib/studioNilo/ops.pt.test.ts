import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useLocaleStore } from "@/i18n/store";
import { describeOps, validateOps } from "./ops";
import type { Op, StudioNiloGraph } from "./contract";

const graph: StudioNiloGraph = {
  nodes: [
    { id: "a1", type: "agent", label: "Redator", config: {} },
    { id: "g1", type: "gate", label: "Revisão final", config: {} },
    { id: "t1", type: "tool", label: "shell", config: {} },
  ],
  edges: [{ source: "a1", sourceHandle: "out", target: "g1", targetHandle: "in" }],
};

// Words that only an English sentence has: none may reach a person reading Portuguese.
const ENGLISH = /\b(is|are|must|has|have|cannot|can't|unknown|the|and|or|at most|per|needs|already|connected|itself|renamed|change|changes|node|nodes|port|label|characters|letters|digits)\b/i;

beforeEach(() => useLocaleStore.setState({ locale: "pt-BR" }));
afterEach(() => useLocaleStore.setState({ locale: "en" }));

describe("Nilo proposals in pt-BR", () => {
  it("describes each change in Portuguese, naming the block kinds and ports", () => {
    const ops: Op[] = [
      { op: "addNode", ref: "n1", type: "agent", label: "Revisor" },
      { op: "connect", from: "g1", fromPort: "fail", to: "n1" },
      { op: "updateNode", id: "g1", config: { checklist: "- x" } },
      { op: "updateNode", id: "a1", label: "Autor" },
      { op: "removeNode", id: "t1" },
      { op: "disconnect", from: "a1", to: "g1" },
    ];
    const lines = describeOps(ops, graph).map((l) => l.text);
    expect(lines).toEqual([
      "Agente “Revisor”",
      "Revisão final falha → Revisor",
      "Revisão final · lista de verificação",
      "Redator · novo nome “Autor”",
      "Ferramenta “shell”",
      "Redator → Revisão final",
    ]);
    for (const line of lines) expect(line).not.toMatch(ENGLISH);
  });

  it("refuses in Portuguese, with no English sentence left", () => {
    const cases: unknown[][] = [
      [{ op: "addNode", ref: "n1", type: "agent" }],
      [{ op: "addNode", ref: "n1", type: "agent", label: "A", extra: 1 }],
      [{ op: "addNode", ref: "n1", type: "agent", label: 3 }],
      [{ op: "addNode", ref: "bad", type: "agent", label: "A" }],
      [{ op: "addNode", ref: "n1", type: "robot", label: "A" }],
      [{ op: "addNode", ref: "n1", type: "agent", label: "A", config: { systemPrompt: 4 } }],
      [{ op: "addNode", ref: "n1", type: "mcp", label: "A", config: { url: "x" } }],
      [{ op: "updateNode", id: "a1" }],
      [{ op: "updateNode", id: "zz", label: "A" }],
      [{ op: "connect", from: "a1", to: "a1" }],
      [{ op: "connect", from: "a1", to: "g1" }],
      [{ op: "connect", from: "g1", fromPort: "nope", to: "a1" }],
      [{ op: "connect", from: "t1", to: "t1x" }],
      [{ op: "disconnect", from: "g1", to: "a1" }],
      [{ op: "fly" }],
      ["x"],
    ];
    for (const ops of cases) {
      const result = validateOps(graph, ops);
      expect(result.ok, JSON.stringify(ops)).toBe(false);
      if (!result.ok) expect(result.errors[0].message, JSON.stringify(ops)).not.toMatch(ENGLISH);
    }
  });

  it("keeps the English sentences in English", () => {
    useLocaleStore.setState({ locale: "en" });
    const result = validateOps(graph, [{ op: "connect", from: "a1", to: "a1" }]);
    expect(!result.ok && result.errors[0].message).toBe("Redator cannot connect to itself");
  });
});