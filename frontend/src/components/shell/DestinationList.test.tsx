import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DestinationList, settingsSectionLabel } from "./DestinationList";
import { useShellStore } from "./shellStore";
import { useCanvasStore } from "@/store/canvasStore";

vi.mock("@/components/providers/providerStore", () => ({
  useProviderStore: (sel: (s: { connections: unknown[]; selectedId: string; select: () => void; loadState: string }) => unknown) =>
    sel({ connections: [], selectedId: "", select: () => {}, loadState: "ready" }),
}));

const docs = { items: [] as { id: string; name: string }[] };
vi.mock("@/lib/studioDocuments", () => ({
  useStudioDocsStore: (sel: (s: { items: unknown[]; refresh: () => Promise<void> }) => unknown) => sel({ items: docs.items, refresh: async () => {} }),
  openSavedHarness: async () => {},
}));

vi.mock("@/lib/studio", () => ({ newStudioHarness: () => {} }));

afterEach(cleanup);
beforeEach(() => {
  useShellStore.setState({ section: "chats", hydrated: true });
});

it("on Studio the list is harnesses, not sessions", () => {
  useShellStore.setState({ section: "studio" });
  render(<DestinationList />);
  expect(screen.getByRole("heading", { name: "Harnesses" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Start blank" })).toBeTruthy();
  expect(screen.queryByText(/sess/i)).toBeNull();
});

it("keeps Start blank plain: Studio's one primary lives in the stage", () => {
  useShellStore.setState({ section: "studio" });
  render(<DestinationList />);
  expect(screen.getByRole("button", { name: "Start blank" }).className).not.toContain("bg-signal");
  expect(screen.getByText("Opens an empty canvas, without Nilo.")).toBeTruthy();
});

it("lists the harness open in the editor, selected, even before it is saved", () => {
  useShellStore.setState({ section: "studio", studioView: "editor" });
  useCanvasStore.setState({ harnessMeta: { id: null, name: "Untitled harness", description: "" } });
  docs.items = [{ id: "h1", name: "Saved one" }];
  render(<DestinationList />);
  const open = screen.getByRole("button", { name: /Untitled harness/ });
  expect(open.getAttribute("aria-current")).toBe("true");
  expect(open.textContent).toContain("Draft");
  expect(screen.getByRole("button", { name: "Saved one" }).getAttribute("aria-current")).toBeNull();
  expect(screen.queryByText(/appear here/)).toBeNull();
  cleanup();
  useCanvasStore.setState({ harnessMeta: { id: "h1", name: "Saved one", description: "" } });
  render(<DestinationList />);
  expect(screen.getAllByRole("button", { name: /Saved one/ })).toHaveLength(1);
  expect(screen.getByRole("button", { name: /Saved one/ }).getAttribute("aria-current")).toBe("true");
  docs.items = [];
});

it("on Settings the list is the settings sections", () => {
  useShellStore.setState({ section: "settings" });
  render(<DestinationList />);
  expect(screen.getByRole("button", { name: "General" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Shortcuts" })).toBeTruthy();
  expect(screen.queryByText(/Your sessions/i)).toBeNull();
});

it("on Providers the list title appears once", () => {
  useShellStore.setState({ section: "providers" });
  render(<DestinationList />);
  expect(screen.getAllByRole("heading", { name: "Connections" })).toHaveLength(1);
});

it("settingsSectionLabel maps the path slug to the section name key", () => {
  expect(settingsSectionLabel("advanced")).toBe("shell.settings.advanced");
  expect(settingsSectionLabel(undefined)).toBe("shell.settings.general");
});
