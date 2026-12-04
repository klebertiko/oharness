import { beforeEach, expect, it, vi } from "vitest";
import { useStudioNiloStore } from "@/store/studioNiloStore";
import { useShellStore } from "@/components/shell/shellStore";
import { useCanvasStore } from "@/store/canvasStore";
import { startStudioNiloFromOverview } from "./studioNiloEntry";

vi.mock("@/lib/studioNilo/api", () => ({ planGraphEdit: vi.fn(() => new Promise(() => undefined)) }));

beforeEach(() => {
  useStudioNiloStore.getState().reset();
  useShellStore.setState({ section: "chats", studioView: "overview", rightOpen: false });
  useCanvasStore.setState({ nodes: [], edges: [], isRunning: false });
});

it("opens a fresh Studio graph, opens Nilo, and sends the description", async () => {
  await startStudioNiloFromOverview("  Research then review  ");
  expect(useShellStore.getState()).toMatchObject({ section: "studio", studioView: "editor", rightOpen: true });
  expect(useStudioNiloStore.getState()).toMatchObject({ open: true, tab: "studioNilo", status: "working" });
  expect(useStudioNiloStore.getState().turns[0]).toMatchObject({ role: "user", text: "Research then review" });
});

it("refuses an empty description", async () => {
  await expect(startStudioNiloFromOverview("   ")).rejects.toThrow("Describe the harness first.");
});
