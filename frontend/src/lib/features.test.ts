import { expect, it } from "vitest";
import { STUDIO_NILO_ENABLED } from "./features";

it("ships with the Studio Nilo entry enabled now that the runtime exists", () => {
  expect(STUDIO_NILO_ENABLED).toBe(true);
});
