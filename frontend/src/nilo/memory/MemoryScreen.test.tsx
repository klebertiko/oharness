import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { axeViolations } from "@/test/axe";
import { useMemoryStore } from "../store";
import { MemoryButton } from "./MemoryButton";
import { MemoryScreen } from "./MemoryScreen";

beforeEach(() => {
  useMemoryStore.setState({ items: [], error: null });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.dataset.theme = "dark";
});

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

const KEPT = { id: "1", kind: "rule", text: "frases curtas", pinned: false, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };

it("lists what is kept and forgets one item", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "DELETE" && url.includes("/nilo/memory/")) return new Response(null, { status: 204 });
    return json([KEPT]);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<MemoryScreen />);
  expect(await screen.findByDisplayValue("frases curtas")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Forget" }));
  expect(fetchMock.mock.calls.some(([url, init]) => init?.method === "DELETE" && String(url).endsWith("/nilo/memory/1"))).toBe(true);
});

it("says why the sidecar refused a write, such as a text that is too long", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "POST" ? json({ detail: { code: "nilo.memory.error.tooLong" } }, 422) : json([]),
    ),
  );
  render(<MemoryScreen />);
  await userEvent.type(screen.getByRole("textbox", { name: "Text" }), "frases curtas");
  await userEvent.click(screen.getByRole("button", { name: "Keep this" }));
  expect(await screen.findByText("That is longer than 600 characters.")).toBeTruthy();
});

it("says the memory is unreachable when the sidecar is down, not that an item is gone", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
  render(<MemoryScreen />);
  expect(await screen.findByText("Memory is unavailable right now. Nothing was changed.")).toBeTruthy();
  expect(screen.queryByText("That item is already gone.")).toBeNull();
});

it("the chat opens the memory screen from its own button", async () => {
  vi.stubGlobal("fetch", vi.fn(() => json([KEPT])));
  render(<MemoryButton />);
  await userEvent.click(screen.getByRole("button", { name: "What Nilo remembers" }));
  expect(await screen.findByDisplayValue("frases curtas")).toBeTruthy();
});

it("has no serious axe violations in either theme", async () => {
  vi.stubGlobal("fetch", vi.fn(() => json([])));
  for (const theme of ["dark", "light"] as const) {
    document.documentElement.dataset.theme = theme;
    const view = render(<MemoryScreen />);
    expect(await axeViolations(view.container)).toEqual([]);
    cleanup();
  }
});
