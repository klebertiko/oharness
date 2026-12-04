import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axeViolations } from "@/test/axe";
import { useThreadStore } from "@/store/threadStore";
import { Sidebar } from "./Sidebar";
import { useShellStore } from "./shellStore";

/** The row's "Chat actions" button; the session's title is its accessible description. */
const actionsFor = (title: string) => {
  const found = screen
    .getAllByRole("button", { name: "Chat actions" })
    .find((b) => b.getAttribute("aria-describedby") && document.getElementById(b.getAttribute("aria-describedby")!)?.textContent === title);
  if (!found) throw new Error(`no actions button for ${title}`);
  return found;
};

const seed = () => {
  const now = Date.now();
  useThreadStore.setState({
    threads: [
      { id: "a", title: "Alpha", createdAt: now, updatedAt: now },
      { id: "b", title: "Bravo", createdAt: now - 1000, updatedAt: now - 1000 },
      { id: "c", title: "Charlie", createdAt: now, updatedAt: now, archived: true },
    ],
    activeThreadId: "a",
    messagesByThread: {},
  });
};

beforeEach(() => {
  localStorage.clear();
  useShellStore.setState({ section: "chats", hydrated: true });
  useThreadStore.setState({ threads: [], activeThreadId: null, messagesByThread: {} });
});
afterEach(cleanup);

describe("Sidebar sessions", () => {
  it("puts the destinations and the utilities on the strip, then the sessions in the list", () => {
    seed();
    render(<Sidebar variant="open" />);
    const navs = screen.getAllByRole("navigation").map((n) => n.getAttribute("aria-label"));
    expect(navs).toEqual(["Destinations", "Connections and settings", "Chats"]);
    expect(screen.getByRole("heading", { level: 2, name: "Sessions" })).toBeTruthy();
  });

  it("names each destination in visible text under its icon, not only in a tooltip", () => {
    render(<Sidebar variant="rail" />);
    for (const name of ["Chats", "Forja", "Studio", "Plugins", "Providers", "Settings"]) {
      expect(screen.getByRole("button", { name }).textContent).toBe(name);
    }
  });

  it("makes New session the primary action on Chats only, so another screen keeps its own (Studio's list has none)", () => {
    render(<Sidebar variant="open" />);
    expect(screen.getByRole("button", { name: "New session" }).className).toContain("bg-signal");
    cleanup();
    useShellStore.setState({ section: "studio" });
    render(<Sidebar variant="open" />);
    expect(screen.queryByRole("button", { name: "New session" })).toBeNull();
    // Studio's own primary is the composer or the editor's empty card, so the list's button stays plain.
    expect(screen.getByRole("button", { name: "Start blank" }).className).not.toContain("bg-signal");
  });

  it("shows the list alone for the hover peek, without a second strip", () => {
    render(<Sidebar variant="list" />);
    expect(screen.queryByRole("navigation", { name: "Destinations" })).toBeNull();
    expect(screen.getByRole("button", { name: "New session" })).toBeTruthy();
  });

  it("says what to do when there are no sessions, without a search field", () => {
    render(<Sidebar variant="open" />);
    expect(screen.getByText("Your sessions show up here, by project.")).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("marks the open session with aria-current and uses no listbox ARIA", () => {
    seed();
    render(<Sidebar variant="open" />);
    const nav = screen.getByRole("navigation", { name: "Chats" });
    expect(within(nav).getByRole("button", { name: /^Alpha/ }).getAttribute("aria-current")).toBe("true");
    expect(within(nav).getByRole("button", { name: /^Bravo/ }).getAttribute("aria-current")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("filters by title and opens archived matches", () => {
    seed();
    render(<Sidebar variant="open" />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search chats" }), { target: { value: "char" } });
    expect(screen.getByRole("button", { name: /Charlie/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Alpha/ })).toBeNull();
    expect(screen.getByText(/Archived/).closest("details")?.open).toBe(true);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "missing" } });
    expect(screen.getByRole("status").textContent).toContain("No matching chats");
  });

  it("ArrowDown and ArrowUp open the neighbouring session", () => {
    seed();
    render(<Sidebar variant="open" />);
    const alpha = screen.getByRole("button", { name: /^Alpha/ });
    alpha.focus();
    fireEvent.keyDown(alpha, { key: "ArrowDown" });
    expect(useThreadStore.getState().activeThreadId).toBe("b");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(useThreadStore.getState().activeThreadId).toBe("a");
  });

  it("renames, archives and deletes from the row menu; delete defaults to Cancel", async () => {
    seed();
    render(<Sidebar variant="open" />);
    await userEvent.click(actionsFor("Alpha"));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Rename", "Archive", "Delete"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Chat name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Renamed{Enter}");
    expect(useThreadStore.getState().threads.find((t) => t.id === "a")?.title).toBe("Renamed");

    await userEvent.click(actionsFor("Bravo"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    expect(useThreadStore.getState().threads.find((t) => t.id === "b")?.archived).toBe(true);

    await userEvent.click(actionsFor("Renamed"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete chat" }));
    expect(useThreadStore.getState().threads.some((t) => t.id === "a")).toBe(false);
  });

  it("keeps the icon strip to New session and destinations", () => {
    seed();
    render(<Sidebar variant="rail" />);
    expect(screen.queryByRole("navigation", { name: "Chats" })).toBeNull();
    expect(screen.getByRole("button", { name: "New session" })).toBeTruthy();
  });

  it("has no axe violations", async () => {
    seed();
    const { container } = render(<Sidebar variant="open" />);
    expect(await axeViolations(container)).toEqual([]);
  });
});
