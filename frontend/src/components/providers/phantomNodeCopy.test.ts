/**
 * Guards against UI/catalog copy that points people at a Studio node type
 * that is not in `NodeType` (the broken "Delegate node" promise, #318).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { en } from "@/i18n/messages.en";
import { ptBR } from "@/i18n/messages.pt-BR";
import { ROLE_VAR } from "@/lib/roles";
import { OLLAMA_CLOUD, PROVIDERS } from "./catalog";

const NODE_TYPES = new Set(Object.keys(ROLE_VAR).map((k) => k.toLowerCase()));

/**
 * UI chrome that is Title Case before "node" but is not a Studio type
 * ("Insert node", "Selected node", …). Real type promises look the same
 * shape ("Delegate node", "Gate node") and are checked against NodeType.
 */
const TITLE_SKIP = new Set([
  "insert",
  "selected",
  "current",
  "next",
  "previous",
  "new",
  "empty",
  "bound",
  "target",
  "source",
  "child",
  "parent",
  "root",
  "graph",
  "canvas",
  "studio",
  "flow",
  "signal",
  "connection",
  "provider",
  "chat",
]);

const HERE = dirname(fileURLToPath(import.meta.url));

/** "Delegate node" / "LLM node" — Title Case name that is not in NodeType. */
function phantomsInEnglish(text: string): string[] {
  const hits: string[] = [];
  for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9]*)\s+node\b/g)) {
    const name = m[1].toLowerCase();
    if (TITLE_SKIP.has(name)) continue;
    if (!NODE_TYPES.has(name)) hits.push(m[0]);
  }
  return hits;
}

/** "nó Delegate" — capitalized name after the accented nó (not English "no"). */
function phantomsInPortuguese(text: string): string[] {
  const hits: string[] = [];
  for (const m of text.matchAll(/\bnó\s+([A-Z][A-Za-z0-9]*)\b/g)) {
    const name = m[1].toLowerCase();
    if (TITLE_SKIP.has(name)) continue;
    if (!NODE_TYPES.has(name)) hits.push(m[0]);
  }
  return hits;
}

describe("provider/catalog copy never promises a Studio node outside NodeType", () => {
  it("i18n catalogs (en + pt-BR)", () => {
    const enHits: string[] = [];
    const ptHits: string[] = [];
    for (const value of Object.values(en)) {
      if (typeof value !== "string") continue;
      enHits.push(...phantomsInEnglish(value));
    }
    for (const value of Object.values(ptBR)) {
      if (typeof value !== "string") continue;
      ptHits.push(...phantomsInPortuguese(value));
    }
    expect(enHits, `en phantoms: ${enHits.join(" | ")}`).toEqual([]);
    expect(ptHits, `pt-BR phantoms: ${ptHits.join(" | ")}`).toEqual([]);
  });

  it("provider catalogue caveat/summary strings", () => {
    const hits: string[] = [];
    for (const spec of [...Object.values(PROVIDERS), OLLAMA_CLOUD]) {
      for (const field of [spec.summary, spec.caveat].filter(Boolean) as string[]) {
        hits.push(...phantomsInEnglish(field));
      }
    }
    expect(hits, `catalog phantoms: ${hits.join(" | ")}`).toEqual([]);
  });

  it("RunBinding hard-coded copy", () => {
    const src = readFileSync(join(HERE, "RunBinding.tsx"), "utf8");
    const hits = phantomsInEnglish(src);
    expect(hits, `RunBinding phantoms: ${hits.join(" | ")}`).toEqual([]);
  });
});
