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

  it("offers Connect as a notice the person chooses from, never a provider named in the composer, and keeps every file action under one menu label", () => {
    expect(ptBR["nilo.connectAction"]).toBe("Conectar");
    expect(ptBR["nilo.noProvider"]).toBe("Nenhuma conexão");
    expect(ptBR["nilo.needConnection"]).toMatch(/^Conecte/);
    for (const k of keys.filter((k) => k.startsWith("nilo."))) expect(ptBR[k], k).not.toMatch(/Anthropic|Ligar/);
    expect(ptBR["studio.bar.fileMenu"]).toBe("Arquivo");
  });

  it("names the first destination Conversas and asks for what the harness should do", () => {
    expect(ptBR["shell.rail.chats"]).toBe("Conversas");
    expect(ptBR["shell.cmd.goChats"]).toBe("Ir para Conversas");
    expect(ptBR["nilo.composerPlaceholder"]).toBe("Descreva o que este harness deve fazer…");
    expect(en["nilo.composerPlaceholder"]).toBe("Describe what this harness should do…");
  });

  it("uses one verb to start with Nilo, and names the blank start for what it is", () => {
    const own = keys.filter((k) => /^studio\./.test(k));
    for (const k of own) expect(ptBR[k], k).not.toMatch(/Montar com o Nilo|Perguntar ao Nilo|Novo harness/);
    for (const k of own) expect(en[k], k).not.toMatch(/Build with Nilo|Draft with Nilo|New harness/);
    expect(ptBR["studio.ov.draftWithNilo"]).toBe("Pedir ao Nilo");
    expect(ptBR["studio.empty.askNilo"]).toBe("Pedir ao Nilo");
    expect(ptBR["studio.bar.askNilo"]).toBe("Pedir ao Nilo");
    expect(ptBR["studio.ov.newHarness"]).toBe("Começar em branco");
    expect(ptBR["studio.ov.blankHint"]).toMatch(/sem o Nilo/);
  });

  it("keeps the file extension out of what the Studio shows", () => {
    expect(ptBR["studio.ov.openOhm"]).toBe("Abrir arquivo");
    expect(ptBR["studio.empty.open"]).toBe("Abrir arquivo");
    expect(ptBR["studio.ov.yoursNote"]).toContain("Exporte uma cópia");
    for (const k of keys.filter((k) => /^studio\.(ov|empty|dock|bar|side)\./.test(k))) expect(ptBR[k], k).not.toMatch(/\.ohm/i);
    for (const k of keys.filter((k) => /^studio\.(ov|empty)\./.test(k))) expect(en[k], k).not.toMatch(/\.ohm/i);
  });

  it("gives the empty-canvas toolbar a visible reason instead of a bare disabled control", () => {
    expect(ptBR["studio.toolbar.addNode"]).toBe("Adicione um bloco para executar");
    expect(ptBR["studio.toolbar.undoEmpty"]).toBe("Nada para desfazer");
    expect(ptBR["studio.toolbar.redoEmpty"]).toBe("Nada para refazer");
  });

  it("leaves no English behind on the empty canvas, the side panel and the Nilo panel", () => {
    const own = keys.filter((k) => /^(studio\.(empty|side)\.|nilo\.)/.test(k));
    expect(own.length).toBeGreaterThan(40);
    for (const k of own) expect(ptBR[k], k).not.toBe(en[k]);
  });
});