import { type Dirent, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { expect, it } from "vitest";
import { en } from "@/i18n/messages.en";
import { ptBR } from "@/i18n/messages.pt-BR";

const ROOT = path.resolve(__dirname, "..");
const PHRASE = /rename|nickname|nome do assistente|assistant name/i;
const NAME_LABEL = /rename|nickname|nome do assistente|assistant name|^(name|nome)$/i;
const NOT_FOUND = /Failed to (load|resolve|fetch dynamically imported)|Cannot find module|does the file exist/i;

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const entries: Dirent[] = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function fieldLabel(el: Element): string {
  const id = el.getAttribute("id");
  const labelled = id
    ? [...el.ownerDocument.querySelectorAll("label")].find((label) => label.getAttribute("for") === id)
    : null;
  return [
    el.getAttribute("aria-label") ?? "",
    el.getAttribute("placeholder") ?? "",
    labelled?.textContent ?? "",
  ].join(" ");
}

it("nilo copy never offers a rename and spells Nilo the same in both languages", () => {
  const keys = (Object.keys(en) as string[]).filter((key) => key.startsWith("nilo."));
  for (const key of keys) {
    const enValue = en[key as keyof typeof en];
    const ptValue = ptBR[key as keyof typeof ptBR];
    expect(key, key).not.toMatch(PHRASE);
    expect(enValue, key).not.toMatch(PHRASE);
    expect(ptValue, key).not.toMatch(PHRASE);
    for (const value of [enValue, ptValue]) {
      for (const hit of value.match(/nilo/gi) ?? []) expect(hit, key).toBe("Nilo");
    }
  }
});

it("no Nilo source offers a rename", () => {
  for (const file of filesUnder(ROOT)) {
    if (file.includes(`${path.sep}__tests__${path.sep}`)) continue;
    if (!/\.(tsx|ts)$/.test(file)) continue;
    expect(readFileSync(file, "utf8"), file).not.toMatch(PHRASE);
  }
});

for (const [relative, exportName] of [
  ["profile/NiloPage.tsx", "NiloPage"],
  ["profile/NiloSettingsSection.tsx", "NiloSettingsSection"],
] as const) {
  it(`${exportName} has no name field`, async (ctx) => {
    let mod: Record<string, unknown>;
    try {
      mod = await import(/* @vite-ignore */ path.join(ROOT, relative));
    } catch (error) {
      // Only a surface that is not shipped yet is skipped, and the report says so. Any other import error fails.
      if (error instanceof Error && NOT_FOUND.test(error.message)) return ctx.skip(`${relative} is not shipped yet`);
      throw error;
    }
    const Component = mod[exportName];
    expect(typeof Component, `${relative} must export ${exportName}`).toBe("function");
    const view = render(createElement(Component as () => null));
    try {
      for (const el of view.container.querySelectorAll("input, textarea")) {
        expect(fieldLabel(el).trim(), relative).not.toMatch(NAME_LABEL);
      }
    } finally {
      cleanup();
    }
  });
}
