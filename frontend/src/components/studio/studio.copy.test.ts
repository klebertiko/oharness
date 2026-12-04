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

  it("names the destinations and the connection in Portuguese, with no English product word left", () => {
    expect(ptBR["shell.rail.providers"]).toBe("Conexões");
    // "Complementos" does not fit under a 60px rail icon; "Extensões" does, and says the same thing.
    expect(ptBR["shell.nav.plugins"]).toBe("Extensões");
    expect(ptBR["nilo.noProvider"]).toBe("Nenhuma conexão");
    expect(ptBR["studio.ov.startsNote"]).toContain("Harness ágil");
    expect(ptBR["studio.dock.title"]).not.toBe("Arquivo");
    const ENGLISH_WORD = /\b[Pp]roviders?\b|\b[Pp]lugins?\b|Agile Harness/;
    const screens = (Object.keys(ptBR) as (keyof typeof ptBR)[]).filter((k) => /^(studio\.|nilo\.|shell\.|sidebar\.props\.|empty\.|screen\.|detail\.back|run\.cliFailure)/.test(k));
    for (const k of screens) expect(ptBR[k], k).not.toMatch(ENGLISH_WORD);
  });

  it("answers the composer with Connect, never Ligar, and puts every file action under one menu label", () => {
    expect(ptBR["nilo.connect"]).toBe("Conectar {label}");
    expect(ptBR["nilo.connectGeneric"]).toBe("Conectar um provedor");
    expect(ptBR["studio.bar.fileMenu"]).toBe("Arquivo");
  });

  it("leaves no English behind on the empty canvas, the side panel and the Nilo panel", () => {
    const own = keys.filter((k) => /^(studio\.(empty|side)\.|nilo\.)/.test(k));
    expect(own.length).toBeGreaterThan(40);
    for (const k of own) expect(ptBR[k], k).not.toBe(en[k]);
  });
});