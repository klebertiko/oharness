import { describe, expect, it } from "vitest";
import {
  CENTER_MIN,
  DOCK_MIN,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  SIDEBAR_OPEN,
  SIDEBAR_RAIL,
  cycleSidebar,
  dockBox,
  dockDrag,
  flowWidth,
  foldsList,
  showsPeek,
  sidebarDrag,
} from "./frame";

describe("sidebar cycle", () => {
  it("cycles open, icon strip, then hidden on a wide window", () => {
    expect(cycleSidebar("open", 1280)).toBe("rail");
    expect(cycleSidebar("rail", 1280)).toBe("hidden");
    expect(cycleSidebar("hidden", 1280)).toBe("open");
  });

  it("toggles the strip and hidden between 768 and 1024", () => {
    expect(cycleSidebar("open", 1024)).toBe("hidden");
    expect(cycleSidebar("hidden", 900)).toBe("rail");
    expect(showsPeek("rail", 900)).toBe(true);
    expect(showsPeek("hidden", 900)).toBe(false);
  });

  it("gives the freed width to the center", () => {
    expect(flowWidth("open", 1440, 336)).toBe(336);
    expect(flowWidth("open", 1440, 200)).toBe(SIDEBAR_MIN);
    expect(flowWidth("rail", 1440, 336)).toBe(SIDEBAR_RAIL);
    expect(flowWidth("hidden", 1440, 336)).toBe(0);
    expect(flowWidth("open", 900, 336)).toBe(SIDEBAR_RAIL);
    expect(flowWidth("open", 700, 336)).toBe(0);
  });

  it("collapses when dragged below half the minimum and restores on reset width", () => {
    expect(sidebarDrag(100).mode).toBe("rail");
    expect(sidebarDrag(200).mode).toBe("open");
    expect(sidebarDrag(200).width).toBe(SIDEBAR_MIN);
    expect(sidebarDrag(600).width).toBe(SIDEBAR_MAX);
  });
});

describe("dock box", () => {
  it("uses the remembered width and yields before the center goes under its minimum", () => {
    const column = dockBox(1440, SIDEBAR_OPEN, true, null);
    expect(column.kind).toBe("column");
    expect(1440 - SIDEBAR_OPEN - column.width).toBeGreaterThanOrEqual(640);
    // A remembered wide panel still yields: the center never drops under its minimum.
    const wide = dockBox(1440, SIDEBAR_MAX, true, 900);
    expect(wide.kind).toBe("column");
    expect(1440 - SIDEBAR_MAX - wide.width).toBe(640);
    // When even the smallest panel would squeeze it, the panel floats over the edge instead.
    expect(dockBox(1100, SIDEBAR_OPEN, true, null).kind).toBe("overlay");
    const tight = dockBox(700, 0, true, null);
    expect(tight.kind).toBe("overlay");
  });

  it("keeps the list at 1440 with the default panel, and folds only when a wider panel would squeeze the center under reading width", () => {
    expect(foldsList(1440, SIDEBAR_OPEN, true, null)).toBe(false);
    expect(1440 - SIDEBAR_OPEN - dockBox(1440, SIDEBAR_OPEN, true, null).width).toBe(784);
    expect(foldsList(1440, SIDEBAR_OPEN, true, 648)).toBe(true);
    expect(foldsList(1440, SIDEBAR_OPEN, false, null)).toBe(false);
    expect(foldsList(1440, SIDEBAR_RAIL, true, null)).toBe(false);
    expect(foldsList(2560, SIDEBAR_OPEN, true, null)).toBe(false);
    // Folded, the center gets the list's width back and keeps its minimum.
    const dock = dockBox(1440, SIDEBAR_RAIL, true, 648);
    expect(1440 - SIDEBAR_RAIL - dock.width).toBeGreaterThan(1440 - SIDEBAR_OPEN - dockBox(1440, SIDEBAR_OPEN, true, 648).width);
    expect(1440 - SIDEBAR_RAIL - dock.width).toBe(720);
    expect(CENTER_MIN).toBe(640);
  });

  it("hides when closed and collapses when dragged under the snap point", () => {
    expect(dockBox(1440, 280, false, 400).kind).toBe("hidden");
    expect(dockDrag(DOCK_MIN / 2 - 1).open).toBe(false);
    expect(dockDrag(300).open).toBe(true);
  });

  it("is a 72px icon strip plus a 264px list by default (224 to 400 when dragged)", () => {
    expect(SIDEBAR_RAIL).toBe(72);
    expect(SIDEBAR_OPEN - SIDEBAR_RAIL).toBe(264);
    expect(SIDEBAR_MIN - SIDEBAR_RAIL).toBe(224);
    expect(SIDEBAR_MAX - SIDEBAR_RAIL).toBe(400);
  });
});
