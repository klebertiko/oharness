import { beforeEach, expect, it } from "vitest";
import { EdgeChangeset, NodeChangeset } from "@xyflow/react";
import { useCanvasStore } from "./canvasStore";
import type { HarnessNode } from "@/lib/types";

const node = (id: string): HarnessNode => ({ id, type: "agent", position: { x: 0, y: 0 }, data: { label: id } as HarnessNode["data"] });

beforeEach(() => useCanvasStore.getState().loadGraph([node("a"), node("b")], [{ id: "a-b", source: "a", target: "b" }]));

it("applies a node changeset without mutating the previous nodes", () => {
  const before = useCanvasStore.getState().nodes;
  useCanvasStore.getState().onNodesChange(new NodeChangeset([{ id: "a", type: "position", position: { x: 9, y: 9 } }, { id: "b", type: "remove" }]));
  expect(useCanvasStore.getState().nodes.map((n) => [n.id, n.position.x])).toEqual([["a", 9]]);
  expect(before.map((n) => n.position.x)).toEqual([0, 0]);
});

it("applies an edge changeset", () => {
  useCanvasStore.getState().onEdgesChange(new EdgeChangeset([{ id: "a-b", type: "select", selected: true }]));
  expect(useCanvasStore.getState().edges[0]).toMatchObject({ selected: true });
  useCanvasStore.getState().onEdgesChange(new EdgeChangeset([{ id: "a-b", type: "remove" }]));
  expect(useCanvasStore.getState().edges).toEqual([]);
});
