import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { axeViolations } from "@/test/axe";
import { useLocaleStore } from "@/i18n/store";
import type { ToolCall } from "./types";
import { ToolOutput } from "./ToolOutput";

const base: ToolCall = {
  callId: "c1",
  name: "exec",
  args: "{}",
  ok: true,
  result: "ok",
};

describe("ToolOutput", () => {
  afterEach(() => {
    cleanup();
    useLocaleStore.setState({ locale: "en" });
  });

  it("shows exit code, truncated, timeout and redactions when present", () => {
    render(
      <ToolOutput
        call={{
          ...base,
          exitCode: 1,
          truncated: true,
          timedOut: true,
          redactions: 2,
          result: "x".repeat(50),
        }}
      />,
    );
    expect(screen.getByText("exit 1")).toBeTruthy();
    expect(screen.getByText("output truncated")).toBeTruthy();
    expect(screen.getByText("timed out")).toBeTruthy();
    expect(screen.getByText("2 secrets redacted")).toBeTruthy();
  });

  it("uses singular redaction wording and hides the meta row when there is nothing to say", () => {
    const { rerender } = render(<ToolOutput call={{ ...base, redactions: 1, result: "ok" }} />);
    expect(screen.getByText("1 secret redacted")).toBeTruthy();
    rerender(<ToolOutput call={{ callId: "c2", name: "read", args: "{}" }} />);
    expect(screen.queryByText(/exit/)).toBeNull();
    expect(screen.queryByText(/redacted/)).toBeNull();
  });

  it("expands and collapses a long result with i18n labels", () => {
    const long = "y".repeat(241);
    render(<ToolOutput call={{ ...base, result: long }} />);
    const toggle = screen.getByRole("button", { name: "expand" });
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "collapse" })).toBeTruthy();

    cleanup();
    useLocaleStore.setState({ locale: "pt-BR" });
    render(<ToolOutput call={{ ...base, result: long }} />);
    expect(screen.getByRole("button", { name: "expandir" })).toBeTruthy();
  });

  it("has no axe violations with meta and a long result", async () => {
    const { container } = render(
      <ToolOutput
        call={{
          ...base,
          exitCode: 0,
          truncated: true,
          redactions: 1,
          result: "z".repeat(300),
        }}
      />,
    );
    expect(await axeViolations(container)).toEqual([]);
  });
});
