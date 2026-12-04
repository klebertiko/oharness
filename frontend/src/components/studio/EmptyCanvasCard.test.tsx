import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EmptyCanvasCard } from "./EmptyCanvasCard";

afterEach(cleanup);

const props = () => ({ onAskNilo: vi.fn(), onAddBlock: vi.fn(), onOpenFile: vi.fn() });

describe("EmptyCanvasCard", () => {
  it("is the editor's one primary while the Nilo panel is closed, and asks Nilo", async () => {
    const p = props();
    render(<EmptyCanvasCard niloPanelOpen={false} {...p} />);
    const ask = screen.getByRole("button", { name: "Build with Nilo" });
    expect(ask.className).toMatch(/bg-signal-fill/);
    await userEvent.setup().click(ask);
    expect(p.onAskNilo).toHaveBeenCalledOnce();
  });

  it("steps down to a plain button once the panel is open, and only focuses the composer", async () => {
    const p = props();
    render(
      <>
        <textarea id="nilo-composer" aria-label="composer" />
        <EmptyCanvasCard niloPanelOpen {...p} />
      </>,
    );
    const ask = screen.getByRole("button", { name: "Build with Nilo" });
    expect(ask.className).not.toMatch(/bg-signal-fill/);
    await userEvent.setup().click(ask);
    expect(p.onAskNilo).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByLabelText("composer"));
  });

  it("offers the other two steps as plain buttons in both states, with no file extension in the words", async () => {
    const p = props();
    render(<EmptyCanvasCard niloPanelOpen={false} {...p} />);
    const user = userEvent.setup();
    for (const name of ["Add a block", "Open file"]) {
      const button = screen.getByRole("button", { name });
      expect(button.className).not.toMatch(/bg-signal-fill/);
      await user.click(button);
    }
    expect(p.onAddBlock).toHaveBeenCalledOnce();
    expect(p.onOpenFile).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toMatch(/\.ohm/i);
  });
});