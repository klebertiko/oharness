import { describe, expect, it } from "vitest";
import { getViewportForBounds } from "@xyflow/react";
import { FIT_PADDING } from "./fitPadding";

/* xyflow 13 reads a bare number as pixels. The framing these paddings were tuned
   for is the xyflow 12 one: floor((v - v / (1 + ratio)) / 2) per side. */
const v12Zoom = (ratio: number, w: number, h: number, bw: number, bh: number) => {
  const side = (v: number) => Math.floor((v - v / (1 + ratio)) * 0.5);
  return Math.min((w - 2 * side(w)) / bw, (h - 2 * side(h)) / bh);
};

describe("fit padding keeps the xyflow 12 framing", () => {
  const cases = [["graph", 0.16], ["proposal", 0.2], ["dock", 0.22]] as const;
  it.each(cases)("%s", (key, ratio) => {
    for (const [w, h, bw, bh] of [[1000, 700, 900, 300], [640, 900, 300, 800], [1440, 820, 2400, 900]]) {
      const { zoom } = getViewportForBounds({ x: 0, y: 0, width: bw, height: bh }, w, h, 0.15, 2.5, FIT_PADDING[key]);
      expect(zoom).toBeCloseTo(v12Zoom(ratio, w, h, bw, bh), 2);
    }
  });
});
