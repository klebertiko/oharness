import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Button } from "./Button";

afterEach(cleanup);

it("the primary variant uses bg-signal-fill", () => {
  render(<Button variant="primary">Run</Button>);
  expect(screen.getByRole("button", { name: "Run" }).className.split(/\s+/)).toContain("bg-signal-fill");
});
