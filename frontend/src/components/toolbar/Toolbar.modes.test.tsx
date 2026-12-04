import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { useCanvasStore } from "@/store/canvasStore";
import { Toolbar } from "./Toolbar";
import userEvent from "@testing-library/user-event";
afterEach(cleanup);
const block = { id: "a", type: "agent" as const, position: { x: 0, y: 0 }, data: { label: "a" } };
it("offers only the two actual execution behaviors, retaining the legacy local alias as Connected", () => {
 useCanvasStore.setState({ executionMode: "local", isRunning: false, nodes: [block] });
 render(<Toolbar onRun={vi.fn()} onStop={vi.fn()} />);
 expect(screen.getAllByRole("radio")).toHaveLength(2);
 expect(screen.getByRole("radio", { name: "Connected" }).getAttribute("aria-checked")).toBe("true");
 expect(screen.queryByRole("radio", { name: "Local" })).toBeNull();
});

it("changes execution mode with arrow keys and keeps one tab stop", async () => {
 const user = userEvent.setup();
 useCanvasStore.setState({ executionMode: "mock", isRunning: false, nodes: [block] });
 render(<Toolbar onRun={vi.fn()} onStop={vi.fn()} />);
 const mock = screen.getByRole("radio", { name: "Mock" });
 const connected = screen.getByRole("radio", { name: "Connected" });
 mock.focus();
 await user.keyboard("{ArrowRight}");
 expect(connected.getAttribute("aria-checked")).toBe("true");
 expect(document.activeElement).toBe(connected);
 expect(mock.tabIndex).toBe(-1);
 expect(connected.tabIndex).toBe(0);
 await user.keyboard("{ArrowLeft}");
 expect(mock.getAttribute("aria-checked")).toBe("true");
 expect(document.activeElement).toBe(mock);
});

it("waits for a flow: with nothing to run, Run is disabled and plain, and the mode switch is not offered", () => {
 useCanvasStore.setState({ executionMode: "mock", isRunning: false, nodes: [] });
 render(<Toolbar onRun={vi.fn()} onStop={vi.fn()} />);
 const run = screen.getByRole("button", { name: /^Run/ }) as HTMLButtonElement;
 expect(run.disabled).toBe(true);
 expect(run.className).not.toContain("bg-signal");
 expect(screen.queryAllByRole("radio")).toHaveLength(0);
 cleanup();
 useCanvasStore.setState({ nodes: [block] });
 render(<Toolbar onRun={vi.fn()} onStop={vi.fn()} />);
 expect((screen.getByRole("button", { name: /^Run/ }) as HTMLButtonElement).disabled).toBe(false);
 expect(screen.getAllByRole("radio")).toHaveLength(2);
});
