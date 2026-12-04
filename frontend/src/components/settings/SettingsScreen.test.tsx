import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axeViolations } from "@/test/axe";
import { useLocaleStore } from "@/i18n/store";
import { applyTheme, storedTheme } from "@/lib/theme";
import * as routes from "@/components/shell/routes";
import { SettingsScreen } from "./SettingsScreen";
import { Settings } from "lucide-react";
import type { Command } from "@/components/shell/commands";

const commands: Command[] = [
  { id: "go:chats", label: "Go to Chats", group: "Go to", icon: Settings, chord: "Alt+1", defaultChord: "Alt+1", run: vi.fn() },
  { id: "shortcuts:open", label: "Keyboard shortcuts", group: "View", icon: Settings, chord: "Mod+/", defaultChord: "Mod+/", run: vi.fn() },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useLocaleStore.setState({ locale: "en" });
});

beforeEach(() => {
  useLocaleStore.setState({ locale: "en" });
  applyTheme("system");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo) => {
      const path = String(url);
      if (path.includes("/health")) return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
      if (path.includes("/diagnostics")) {
        return new Response(JSON.stringify({ app: { version: "0.0.1-test", os: "Windows" } }), { status: 200 });
      }
      return new Response("missing", { status: 404 });
    }),
  );
});

describe("SettingsScreen", () => {
  it("shows translated section titles instead of the raw section id", () => {
    render(<SettingsScreen section="general" commands={commands} />);
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "General" })).toBeTruthy();
    expect(screen.queryByText(/^general$/)).toBeNull();
    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeTruthy();
  });

  it("navigates to another section from the section list", async () => {
    const user = userEvent.setup();
    const go = vi.spyOn(routes, "navigate");
    render(<SettingsScreen section="general" commands={commands} />);
    await user.click(screen.getByRole("link", { name: "Shortcuts" }));
    expect(go).toHaveBeenCalledWith("/settings/shortcuts");
  });

  it("applies the chosen theme", async () => {
    const user = userEvent.setup();
    render(<SettingsScreen section="general" commands={commands} />);
    await user.click(screen.getByRole("radio", { name: "Light (Ivory)" }));
    expect(storedTheme()).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("switches language from the General section", async () => {
    const user = userEvent.setup();
    render(<SettingsScreen section="general" commands={commands} />);
    await user.click(screen.getByRole("radio", { name: "Português (Brasil)" }));
    expect(document.documentElement.lang).toBe("pt-BR");
    expect(screen.getByRole("heading", { level: 1, name: "Configurações" })).toBeTruthy();
  });

  it("filters settings by search and opens the matching section", async () => {
    const user = userEvent.setup();
    const go = vi.spyOn(routes, "navigate");
    render(<SettingsScreen section="general" commands={commands} />);
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "theme");
    expect(screen.getByRole("heading", { level: 2, name: "Matching settings" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Theme/ }));
    expect(go).toHaveBeenCalledWith("/settings/general");
  });

  it("lists shortcuts and offers the shortcut sheet", () => {
    render(<SettingsScreen section="shortcuts" commands={commands} />);
    expect(screen.getByText("Go to Chats")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open the shortcut list" })).toBeTruthy();
  });

  it("shows the default data folder without inventing a live path", () => {
    render(<SettingsScreen section="data" commands={commands} />);
    expect(screen.getByText(/dev\.oharness\.app/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy path" })).toBeTruthy();
  });

  it("loads version and engine status on Advanced", async () => {
    render(<SettingsScreen section="advanced" commands={commands} />);
    await waitFor(() => {
      expect(screen.getByText("0.0.1-test")).toBeTruthy();
      expect(screen.getByText("Answering")).toBeTruthy();
    });
  });

  it("has no axe violations on General", async () => {
    const { container } = render(<SettingsScreen section="general" commands={commands} />);
    expect(await axeViolations(container)).toEqual([]);
  });
});
