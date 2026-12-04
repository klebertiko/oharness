import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PROVIDERS } from "./catalog";
import { setupGuideUrl } from "./guide";

const guidesDir = resolve(__dirname, "../../../../docs/guides/providers");
const ids = Object.keys(PROVIDERS);

describe("setup guide links", () => {
  it("points only at guides that exist in the repo", () => {
    for (const id of ids) {
      const url = setupGuideUrl(id);
      if (url === null) continue;
      const file = url.split("/").pop() as string;
      expect(existsSync(resolve(guidesDir, file)), `${id}: ${file}`).toBe(true);
    }
  });

  it("has no guide for endpoints the screen cannot create", () => {
    expect(setupGuideUrl("openai-compatible")).toBeNull();
    expect(setupGuideUrl("anthropic-gateway")).toBeNull();
    expect(existsSync(resolve(guidesDir, "openai-compatible.md"))).toBe(false);
    expect(existsSync(resolve(guidesDir, "anthropic-gateway.md"))).toBe(false);
  });

  it("every guide is English with its own title and no step the screen lacks", () => {
    for (const id of ids) {
      const url = setupGuideUrl(id);
      if (url === null) continue;
      const text = readFileSync(resolve(guidesDir, `${id}.md`), "utf8");
      const h1 = text.split("\n")[0];
      expect(h1.startsWith("# "), `${id} H1`).toBe(true);
      expect(h1, `${id} H1 is its own`).not.toBe("# How to configure");
      expect(text, `${id} has no missing step`).not.toMatch(/Add account|add an? \w+ account/i);
      expect(text, `${id} is English`).not.toMatch(/\bEntrar\b/);
    }
  });

  it("every provider with a guide names its vendor docs", () => {
    for (const id of ids) {
      if (setupGuideUrl(id) === null) continue;
      expect(PROVIDERS[id as keyof typeof PROVIDERS].docs, `${id} docs`).toMatch(/^https:\/\//);
    }
  });
});
