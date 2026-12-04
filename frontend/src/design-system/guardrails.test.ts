import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The design system's own rules, enforced on the source: no colour, radius or
 * font size outside the tokens, state colours only as text through their text
 * forms, one focus ring, and an English interface. These replace the "lint
 * (later)" item in docs/design-system/adoption.md. Dev fixtures under
 * src/app/dev are exempt.
 */
const SRC = path.resolve(__dirname, "..");

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

const files = walk(SRC)
  .filter((f) => /\.(tsx?|css)$/.test(f))
  .filter((f) => !/\.test\.(tsx?)$/.test(f) && !f.includes(`${path.sep}app${path.sep}dev${path.sep}`) && !f.includes(`${path.sep}test${path.sep}`));

const lines = files.flatMap((f) =>
  fs
    .readFileSync(f, "utf8")
    .split("\n")
    .map((text, i) => ({ file: path.relative(SRC, f), n: i + 1, text }))
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l.text)),
);

const offenders = (re: RegExp, only?: RegExp) =>
  lines.filter((l) => re.test(l.text) && (!only || only.test(l.file))).map((l) => `${l.file}:${l.n}  ${l.text.trim().slice(0, 100)}`);

describe("design-system guardrails", () => {
  it("has no arbitrary font sizes (use t-meta, t-body, t-title, t-reading, t-display)", () => {
    expect(offenders(/\btext-\[\d/)).toEqual([]);
  });

  it("has no arbitrary radii (use radius-control, panel, float, composer, hero)", () => {
    expect(offenders(/\brounded-\[/)).toEqual([]);
  });

  it("has no raw colours in classes or inline styles", () => {
    expect(offenders(/\b(?:bg|text|border|ring|fill|stroke|from|to|via)-\[(?:#|rgb|hsl|oklch)/, /\.tsx$/)).toEqual([]);
    expect(offenders(/["'`]#[0-9a-fA-F]{3,8}["'`]/, /\.tsx?$/)).toEqual([]);
  });

  it("marks a selected row with shadow-selected, not an ad hoc inset shadow", () => {
    expect(offenders(/shadow-\[inset_2px_0_0/, /\.tsx$/)).toEqual([]);
  });

  it("takes transition times and easing from the tokens (the 620ms march and the reduced-motion reset are the only literals)", () => {
    expect(offenders(/transition[^;]*(?:\b\d*\.?\d+m?s\b|cubic-bezier)/, /\.css$/).filter((o) => !o.includes("0.01ms"))).toEqual([]);
  });

  it("uses a scale class, not an arbitrary even pixel value, for spacing and size (odd 3, 5, 7, 9, 11px marker sizes are documented in audit/components.md)", () => {
    expect(offenders(/(?<![\w-])(?:min-w|min-h|max-h|w|h|px|py|pl|pr|pt|pb|mt|mb|my|mx|gap|size|top|left|right|bottom|inset)-\[\d*[02468]px\]/, /\.tsx$/)).toEqual([]);
  });

  it("uses state colours as text only through warn-text, fault-text and signal-text", () => {
    expect(offenders(/(?<![-\w])(?:hover:|focus:)?text-(?:warn|fault|signal)(?![-\w])/, /\.tsx$/)).toEqual([]);
  });

  it("puts fault-ink, not signal-ink, on a fault fill (signal-ink is dark in Graphite: 3.7:1)", () => {
    expect(offenders(/(?:bg-fault(?![-\w])|var\(--fault\)).*signal-ink|signal-ink.*(?:bg-fault(?![-\w])|var\(--fault\))/, /\.tsx$/)).toEqual([]);
  });

  it("only sets a control edge with line-strong (no border-line-soft on inputs)", () => {
    const inputs = offenders(/<(?:input|textarea|select)\b[^>]*border-line-soft/, /\.tsx$/);
    expect(inputs).toEqual([]);
  });

  it("never edges a field with the hairline (line or line-soft), even when the element spans lines", () => {
    const bad = files
      .filter((f) => f.endsWith(".tsx"))
      .flatMap((f) => {
        const text = fs.readFileSync(f, "utf8");
        return [...text.matchAll(/<(input|textarea|select)\b[\s\S]*?(?:\/>|<\/\1>)/g)]
          .filter((m) => /\bborder-line(?:-soft)?(?![-\w])/.test(m[0]))
          .map((m) => `${path.relative(SRC, f)}:${text.slice(0, m.index).split("\n").length}`);
      });
    expect(bad).toEqual([]);
  });

  it("never removes the focus ring without a stated replacement", () => {
    // Allowed: a wrapper draws the ring (composer, palette tick) or the element is a programmatic focus target.
    const allowed = ["agent/ChatComposer.tsx", "studio/StudioOverview.tsx", "shell/CommandPalette.tsx", "shell/AppShell.tsx", "ui/Combobox.tsx"].map((f) => f.replace(/\//g, path.sep));
    const bad = offenders(/\boutline-(?:none|hidden)\b/, /\.tsx$/).filter((o) => !allowed.some((a) => o.startsWith(`components${path.sep}${a}`)));
    expect(bad).toEqual([]);
  });

  it("keeps every text size between 12 and 32px, in the tokens and in the stylesheets", () => {
    const tokens = JSON.parse(fs.readFileSync(path.resolve(SRC, "../../docs/design-system/tokens.json"), "utf8"));
    const sizes = Object.entries(tokens.typography as Record<string, { $value?: { fontSize?: string } }>)
      .filter(([, v]) => /px$/.test(v.$value?.fontSize ?? ""))
      .map(([k, v]) => `tokens.json ${k} ${v.$value!.fontSize}`);
    for (const f of files.filter((x) => x.endsWith(".css"))) {
      const css = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const m of css.matchAll(/(?:font-size|--text-[a-z]+|--transcript-size)\s*:\s*([\d.]+)px/g)) sizes.push(`${path.relative(SRC, f)} ${m[0]}`);
    }
    const outside = sizes.filter((x) => {
      const px = Number(/([\d.]+)px$/.exec(x)?.[1]);
      return !(px >= 12 && px <= 32);
    });
    expect(sizes.length).toBeGreaterThan(10);
    expect(outside).toEqual([]);
    expect(offenders(/fontSize:\s*["'`]?\d/, /\.tsx$/)).toEqual([]);
  });

  it("sets Sora (t-hero, t-display, t-title, font-display) only on a heading, a dialog title or the wordmark", () => {
    const heading = /^(?:h[1-6]|[\w.]*\.Title)$/;
    const bad = files
      .filter((f) => f.endsWith(".tsx"))
      .flatMap((f) => {
        const text = fs.readFileSync(f, "utf8");
        return [...text.matchAll(/<([A-Za-z][\w.]*)\b(?:[^<>]|=>)*?\b(?:t-hero|t-display|t-title|font-display)\b/g)]
          .filter((m) => !heading.test(m[1]) && !m[0].includes("oh-wordmark"))
          .map((m) => `${path.relative(SRC, f)}:${text.slice(0, m.index).split("\n").length} <${m[1]}>`);
      });
    expect(bad).toEqual([]);
    const css = fs.readFileSync(path.join(SRC, "app", "globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /var\(--font-display\)/.test(m[2])).map((m) => m[1].trim());
    expect(rules).toEqual([".t-hero", ".t-display", ".t-title"]);
  });

  it("writes colour only as a token: no colour literal in a stylesheet outside a custom property", () => {
    const bad = files
      .filter((f) => f.endsWith(".css"))
      .flatMap((f) =>
        fs
          .readFileSync(f, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
          .split("\n")
          .map((text, i) => ({ text, at: `${path.relative(SRC, f)}:${i + 1}` })),
      )
      // A mask is alpha, not colour: #000 there means "opaque".
      .filter((l) => /#[0-9a-fA-F]{3,8}\b|\b(?:oklch|oklab|rgba?|hsla?|lab|lch)\(/.test(l.text) && !/^\s*--[\w-]+\s*:/.test(l.text) && !/mask-image/.test(l.text))
      .map((l) => `${l.at}  ${l.text.trim().slice(0, 100)}`);
    expect(bad).toEqual([]);
  });

  it("writes colour only as a token in TypeScript too (three named exceptions)", () => {
    // theme.ts paints the native window before CSS loads; contrastPairs.ts parses the tokens; the canvas minimap mask is alpha over the graph.
    const allowed = ["lib/theme.ts", "components/ui/contrastPairs.ts", "components/canvas/HarnessCanvas.tsx"].map((f) => f.replace(/\//g, path.sep));
    const bad = offenders(/\b(?:oklch|oklab|rgba?|hsla?)\(/, /\.tsx?$/).filter((o) => !allowed.some((a) => o.startsWith(a)));
    expect(bad).toEqual([]);
  });

  it("keeps accented text inside src/i18n (ADR 0034): everything else in src is English", () => {
    const outside = offenders(/[À-ÖØ-öø-ÿ]/, /\.tsx?$/).filter((o) => !o.startsWith(`i18n${path.sep}`));
    expect(outside).toEqual([]);
  });
});
