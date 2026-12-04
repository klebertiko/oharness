import { describe, expect, it } from "vitest";
import { en } from "@/i18n/messages.en";
import { ptBR } from "@/i18n/messages.pt-BR";

const keys = (Object.keys(en) as (keyof typeof en)[]).filter((k) => /^(studio\.|nilo\.)/.test(k));
const BANNED = /framework|sample|template|preset|copilot/i;
const JARGON = /[Gg]rafo|[Bb]undle|\bOHM\b|(^|[^\p{L}])[Nn]ós?([^\p{L}]|$)/u;

describe("Studio copy in pt-BR", () => {
  it("never uses a banned word", () => {
    for (const k of keys) expect(ptBR[k], k).not.toMatch(BANNED);
  });

  it("keeps jargon out of the Studio and Nilo screens", () => {
    for (const k of keys) expect(ptBR[k], k).not.toMatch(JARGON);
  });

  it("leaves no English behind on the empty canvas, the side panel and the Nilo panel", () => {
    const own = keys.filter((k) => /^(studio\.(empty|side)\.|nilo\.)/.test(k));
    expect(own.length).toBeGreaterThan(40);
    for (const k of own) expect(ptBR[k], k).not.toBe(en[k]);
  });
});