import { describe, expect, it } from "vitest";

/** The first-session send button uses --signal-fill with --signal-fill-ink, the same
    primary as Ligar / Entrar com uma assinatura, in both themes. These are the
    token values from globals.css. The test fails if a lighter fill drops the
    icon below 4.5:1, or if the old 45% fade over cream comes back. */

const LIGHT_FILL = [0.4, 0.125, 190] as const;
const DARK_FILL = [0.47, 0.125, 190] as const;
const INK = [0.985, 0.005, 82] as const;
const CREAM = [0.965, 0.008, 82] as const;

function oklchToLinearSrgb(L: number, C: number, Hdeg: number): [number, number, number] {
  const H = (Hdeg * Math.PI) / 180;
  const a = C * Math.cos(H);
  const b = C * Math.sin(H);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function toSrgb(c: number): number {
  const x = Math.min(1, Math.max(0, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
}

function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(oklch: readonly [number, number, number]): number {
  const [r, g, b] = oklchToLinearSrgb(...oklch).map(toSrgb).map(toLinear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function fadeOn(fg: readonly [number, number, number], bg: readonly [number, number, number], alpha: number): number {
  const fs = oklchToLinearSrgb(...fg).map(toSrgb);
  const bs = oklchToLinearSrgb(...bg).map(toSrgb);
  const mixed = fs.map((f, i) => alpha * f + (1 - alpha) * bs[i]) as [number, number, number];
  const [r, g, b] = mixed.map(toLinear);
  const faded = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const [hi, lo] = [faded, luminance(bg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("first-session send contrast", () => {
  it("the solid primary fill keeps the light icon at 4.5:1 or better in both themes", () => {
    expect(contrast(LIGHT_FILL, INK)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(DARK_FILL, INK)).toBeGreaterThanOrEqual(4.5);
  });

  it("fading that fill to 45% on cream falls to about 2.2:1, which is why disabled send never uses opacity", () => {
    expect(fadeOn(LIGHT_FILL, CREAM, 0.45)).toBeCloseTo(2.2, 1);
    expect(fadeOn(LIGHT_FILL, CREAM, 0.45)).toBeLessThan(4.5);
  });
});

/* Token values from globals.css: the open-connections link (signal-text),
   the lead under the title (ink-dim), and the disabled send (ink on sub-300). */
const LIGHT_BG = [0.965, 0.008, 82] as const;
const DARK_BG = [0.17, 0.006, 72] as const;
const LIGHT_LINK = [0.48, 0.1, 190] as const;
const DARK_LINK = [0.7, 0.105, 190] as const;
const LIGHT_LEAD = [0.38, 0.011, 75] as const;
const DARK_LEAD = [0.82, 0.007, 82] as const;
const LIGHT_DISABLED_BG = [0.905, 0.01, 82] as const;
const DARK_DISABLED_BG = [0.295, 0.009, 72] as const;
const LIGHT_DISABLED_INK = [0.235, 0.012, 75] as const;
const DARK_DISABLED_INK = [0.945, 0.006, 82] as const;

describe("open-connections link contrast", () => {
  it("the link token stays at 5:1 or better on the page in both themes", () => {
    expect(contrast(LIGHT_LINK, LIGHT_BG)).toBeGreaterThanOrEqual(5);
    expect(contrast(DARK_LINK, DARK_BG)).toBeGreaterThanOrEqual(5);
  });
});

describe("title lead contrast", () => {
  it("the secondary ink under the title stays at 4.7:1 or better in both themes", () => {
    expect(contrast(LIGHT_LEAD, LIGHT_BG)).toBeGreaterThanOrEqual(4.7);
    expect(contrast(DARK_LEAD, DARK_BG)).toBeGreaterThanOrEqual(4.7);
  });
});

describe("disabled send contrast", () => {
  it("the icon on the neutral disabled fill stays at 4.5:1 or better in both themes", () => {
    expect(contrast(LIGHT_DISABLED_INK, LIGHT_DISABLED_BG)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(DARK_DISABLED_INK, DARK_DISABLED_BG)).toBeGreaterThanOrEqual(4.5);
  });
});
