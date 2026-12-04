import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DestinationList, settingsSectionLabel } from "./DestinationList";
import { useShellStore } from "./shellStore";

vi.mock("@/components/providers/providerStore", () => ({
  useProviderStore: (sel: (s: { connections: unknown[]; selectedId: string; select: () => void; loadState: string }) => unknown) =>
    sel({ connections: [], selectedId: "", select: () => {}, loadState: "ready" }),
}));

vi.mock("@/lib/studioDocuments", () => ({
  useStudioDocsStore: (sel: (s: { items: unknown[]; refresh: () => Promise<void> }) => unknown) => sel({ items: [], refresh: async () => {} }),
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
  expect(screen.getByRole("button", { name: "New harness" })).toBeTruthy();
  expect(screen.queryByText(/sess/i)).toBeNull();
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
