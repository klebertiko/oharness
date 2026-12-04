import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { PEEK_LEAVE_MS, usePeek } from "./usePeek";

afterEach(cleanup);

function Probe() {
  const peek = usePeek(true);
  return (
    <div {...peek.hostProps} className="oh-peek-host">
      <button type="button">Providers</button>
      <button type="button">Settings</button>
      <div className="oh-peek" style={{ display: peek.open ? "flex" : "none" }}>
        <button type="button">Peek session</button>
      </div>
    </div>
  );
}

const peekEl = () => document.querySelector(".oh-peek") as HTMLElement;
const peekOpen = () => peekEl().style.display !== "none";

it("Tab from the last strip icon enters the peek, and Esc closes and restores focus", async () => {
  const user = userEvent.setup();
  render(
    <>
      <Probe />
      <button type="button">Stage</button>
    </>,
  );
  screen.getByRole("button", { name: "Settings" }).focus();
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Peek session" }));
  expect(peekOpen()).toBe(true);
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Settings" }));
  expect(peekOpen()).toBe(false);
});

it("hover opens the peek and a short delay after leave closes it", async () => {
  render(<Probe />);
  const host = document.querySelector(".oh-peek-host")!;
  expect(peekOpen()).toBe(false);
  fireEvent.pointerEnter(host);
  expect(peekOpen()).toBe(true);
  fireEvent.pointerLeave(host);
  expect(peekOpen()).toBe(true);
  await act(async () => {
    await new Promise((r) => setTimeout(r, PEEK_LEAVE_MS + 30));
  });
  expect(peekOpen()).toBe(false);
});

it("a mouse click on a strip destination closes the peek", async () => {
  const user = userEvent.setup();
  render(<Probe />);
  const host = document.querySelector(".oh-peek-host")!;
  fireEvent.pointerEnter(host);
  expect(peekOpen()).toBe(true);
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(peekOpen()).toBe(false);
});
