import { describe, expect, it } from "vitest";
import { soberMinutes } from "./format";

describe("soberMinutes", () => {
  it("rounds to whole minutes and never reports zero", () => {
    expect(soberMinutes(12_000)).toBe(1);
    expect(soberMinutes(90_000)).toBe(2);
    expect(soberMinutes(0)).toBe(1);
  });
});
