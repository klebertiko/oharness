import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Menu } from "./Menu";

afterEach(cleanup);

const items = [
  { id: "a", label: "First", onSelect: vi.fn() },
  { id: "b", label: "More", items: [{ id: "c", label: "Nested", onSelect: vi.fn() }] },
];

it("hangs from the trigger's right edge when aligned to the end, and opens submenus to the left", async () => {
  render(<Menu label="File" items={items} align="end" hint="Every file action" />);
  const trigger = screen.getByRole("button", { name: "File" });
  expect(trigger.getAttribute("title")).toBe("Every file action");
  await userEvent.click(trigger);
  const menu = screen.getByRole("menu");
  const anchor = menu.parentElement as HTMLElement;
  expect(anchor.style.right).not.toBe("");
  expect(anchor.style.left).toBe("");
  await userEvent.click(screen.getByRole("menuitem", { name: "More" }));
  const sub = screen.getAllByRole("menu")[1].parentElement as HTMLElement;
  expect(sub.className).toContain("right-full");
  await userEvent.click(screen.getByRole("menuitem", { name: "Nested" }));
  expect(items[1].items![0].onSelect).toHaveBeenCalled();
});

it("keeps the default alignment to the start", async () => {
  render(<Menu label="File" items={items} />);
  await userEvent.click(screen.getByRole("button", { name: "File" }));
  const anchor = screen.getByRole("menu").parentElement as HTMLElement;
  expect(anchor.style.left).not.toBe("");
  expect(anchor.style.right).toBe("");
});