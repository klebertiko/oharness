import { afterEach, beforeEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ValidateDock } from "./ValidateDock";
import { useCanvasStore } from "@/store/canvasStore";
import { useHarnessSessionStore } from "@/store/harnessSessionStore";

const block = { id: "a", type: "agent" as const, position: { x: 0, y: 0 }, data: { label: "a" } };

beforeEach(() => {
  useCanvasStore.setState({ isRunning: false, nodes: [], edges: [], harnessMeta: { id: null, name: "Untitled", description: "" } });
  useHarnessSessionStore.setState({ activeBundle: null });
});
afterEach(cleanup);

it("stays out of the way on an empty canvas, with no label of its own, and keeps the import input", () => {
  const { container } = render(<ValidateDock />);
  const dock = container.querySelector("section") as HTMLElement;
  expect(dock.className).toBe("hidden");
  expect(container.querySelector('input[type="file"]')).toBeTruthy();
});

it("shows its actions, named by what they do, once there is a flow", () => {
  useCanvasStore.setState({ nodes: [block] });
  const { container } = render(<ValidateDock />);
  expect((container.querySelector("section") as HTMLElement).className).not.toContain("hidden");
  for (const name of ["Validate", "Plan simulation", "Export .ohm", "Import .ohm"]) expect(screen.getByRole("button", { name })).toBeTruthy();
  // No caption such as "File" beside the buttons: each one says what it does.
  expect(screen.queryByText("File", { exact: true })).toBeNull();
});