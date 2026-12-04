import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PEEK_LEAVE_MS, usePeek } from "./usePeek";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Probe() {
  const peek = usePeek(true);
  return (
    <div {...peek.hostProps} className="oh-peek-host">
      <button type="button">Providers</button>
      <button type="button">Settings</button>
      <div ref={peek.peekRef} className="oh-peek" style={{ display: peek.open ? "flex" : "none" }}>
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

it("keyboard focus arriving from outside the host opens the peek", async () => {
  const user = userEvent.setup();
  render(
    <>
      <Probe />
      <button type="button" id="oh-main">
        Stage
      </button>
    </>,
  );
  const stage = screen.getByRole("button", { name: "Stage" });
  stage.focus();
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Settings" }));
  expect(peekOpen()).toBe(true);
});

it("blur with relatedTarget outside the host closes the keyboard peek", async () => {
  const user = userEvent.setup();
  render(
    <>
      <Probe />
      <button type="button">Stage</button>
    </>,
  );
  const stage = screen.getByRole("button", { name: "Stage" });
  stage.focus();
  await user.tab({ shift: true });
  expect(peekOpen()).toBe(true);
  const host = document.querySelector(".oh-peek-host")!;
  fireEvent.blur(host, { relatedTarget: stage });
  expect(peekOpen()).toBe(false);
});

it("hover opens the peek and a short delay after leave closes it", () => {
  vi.useFakeTimers();
  render(<Probe />);
  const host = document.querySelector(".oh-peek-host")!;
  expect(peekOpen()).toBe(false);
  fireEvent.pointerEnter(host);
  expect(peekOpen()).toBe(true);
  fireEvent.pointerLeave(host);
  expect(peekOpen()).toBe(true);
  act(() => {
    vi.advanceTimersByTime(PEEK_LEAVE_MS);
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

it("Esc on a hover peek with focus outside the host closes it and still reaches a listener", async () => {
  const user = userEvent.setup();
  render(
    <>
      <Probe />
      <button type="button">Stage</button>
    </>,
  );
  const host = document.querySelector(".oh-peek-host")!;
  fireEvent.pointerEnter(host);
  expect(peekOpen()).toBe(true);
  screen.getByRole("button", { name: "Stage" }).focus();
  let reached = false;
  const onEsc = (e: KeyboardEvent) => {
    if (e.key === "Escape") reached = true;
  };
  window.addEventListener("keydown", onEsc);
  try {
    await user.keyboard("{Escape}");
    expect(peekOpen()).toBe(false);
    expect(reached).toBe(true);
  } finally {
    window.removeEventListener("keydown", onEsc);
  }
});
