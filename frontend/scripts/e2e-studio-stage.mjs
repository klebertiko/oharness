/**
 * Studio stage and editor in Portuguese (screen 3 of #590): one way to start a
 * harness and one primary action per screen, no English left in the editor, the
 * header on one row with its file actions in one menu, an empty canvas that
 * offers real next steps without a second layer of controls around it, and the
 * Nilo panel opened from it.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { leavePeek } from "./destination.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.OHM_E2E_URL || "http://127.0.0.1:3000";
const API = "http://127.0.0.1:18099";
const stubs = {
  "GET /health": { status: "ok" },
  "GET /cowork/projects": { projects: [] },
  "GET /providers/clis": { clis: [] },
  "GET /providers/connections": { connections: [] },
  "GET /bundles/examples": { examples: [] },
  "GET /harnesses/": [],
  "GET /flow/config": { enabled: false },
  "GET /usage/summary": { totalTokens: 0, totalCostUsd: 0, unpricedTokens: 0, budget: { limitUsd: null, spentUsd: 0, remainingUsd: null, pct: null, state: "unset" }, byConnection: [], bySource: [] },
};
const launch = process.env.OHM_BROWSER_EXECUTABLE
  ? { executablePath: process.env.OHM_BROWSER_EXECUTABLE, headless: true }
  : { channel: process.env.OHM_BROWSER_CHANNEL || "msedge", headless: true };
const browser = await chromium.launch(launch);
const errors = [];

// Every visible primary button on the screen, enabled or not: the screen has one, never two.
const primaries = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".oh-shell button")]
      .filter((b) => /(^|\s)bg-signal-fill(\s|$)/.test(b.className) && b.getBoundingClientRect().width > 0)
      .map((b) => b.textContent.trim()),
  );

async function open(viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block", locale: "pt-BR" });
  await context.addInitScript(() => {
    try { localStorage.setItem("oharness-locale", "pt-BR"); } catch { /* storage blocked */ }
    window.__OH_API__ = "http://127.0.0.1:18099";
  });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== API) return route.abort();
    const key = `${route.request().method()} ${url.pathname}`;
    if (key in stubs) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stubs[key]) });
    return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "/studio", { waitUntil: "networkidle" });
  return { context, page };
}

// 1440: the list is docked, so the stage must not offer a second "Começar em branco".
{
  const { context, page } = await open({ width: 1440, height: 900 });
  await leavePeek(page);
  await page.getByRole("heading", { level: 1, name: "Studio" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Começar em branco", exact: true }).count(), 1, "one Começar em branco on the Studio screen");
  assert.equal(await page.locator("#oh-main").getByRole("button", { name: "Começar em branco", exact: true }).count(), 0, "the stage does not repeat it");
  assert.equal(await page.getByRole("button", { name: "Pesquisa e revisão" }).count(), 1, "the ideas are offered");
  assert.deepEqual(await primaries(page), ["Pedir ao Nilo"], "the stage has one primary, and the list's Começar em branco is not it");
  const rail = await page.locator(".oh-shell").textContent();
  for (const label of ["Conversas", "Conexões", "Extensões"]) assert.match(rail, new RegExp(label), `the rail says ${label}`);
  assert.doesNotMatch(rail, /\bChats\b/, "the first destination is not left in English");
  // The stage speaks of files, not of an extension.
  const stageText = await page.locator("#oh-main").textContent();
  assert.doesNotMatch(stageText, /\.ohm/i, "no .ohm on the stage");
  assert.match(stageText, /Exporte uma cópia/);
  await page.locator("#oh-main").getByRole("button", { name: "Abrir arquivo", exact: true }).waitFor();

  await page.getByRole("button", { name: "Começar em branco", exact: true }).click();
  await page.getByText("Este harness ainda não tem blocos").waitFor();
  for (const name of ["Pedir ao Nilo", "Adicionar bloco", "Abrir arquivo"]) {
    await page.getByRole("button", { name, exact: true }).waitFor();
  }
  const text = await page.locator(".oh-shell").textContent();
  for (const english of [
    /This canvas/, /Untitled/, /Add a block/, /Blocks list/, /Ask Nilo/, /Bundle\b/, /Export \.ohm/, /Import \.ohm/,
    /Plugins/, /Providers/, /\bChats\b/, /\.ohm/, /[Pp]rovider\b/, /Agile/, /\bFile\b/, /\bSave\b/, /\bRun\b/, /Mock\b/, /Connected/, /Zoom/, /\bNew\b/,
  ]) {
    assert.doesNotMatch(text, english, `no English left: ${english}`);
  }

  // One primary: the empty card asks Nilo. The header does not repeat it, Save is plain, Run waits
  // for a flow (disabled, no mode switch), and the list shows the open draft instead of a blank column.
  assert.deepEqual(await primaries(page), ["Pedir ao Nilo"], "the empty editor has one primary");
  assert.equal(await page.getByRole("button", { name: "Pedido ao Nilo" }).count(), 0, "the header does not repeat asking Nilo");
  assert.equal(await page.getByRole("button", { name: "Usar no chat" }).count(), 0, "nothing to use in chat yet");
  assert.equal(await page.getByRole("button", { name: "Executar" }).isDisabled(), true, "Executar waits for a flow");
  await page.getByText("Adicione um bloco para executar", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Desfazer", exact: true }).count(), 0, "no dead undo on a canvas with nothing to take back");
  assert.equal(await page.getByRole("button", { name: "Refazer", exact: true }).count(), 0, "no dead redo either");
  assert.equal(await page.getByRole("radio").count(), 0, "no Simulado/Conectado switch before there is a flow");
  const current = page.locator("[aria-current=true]", { hasText: "Harness sem título" });
  assert.equal(await current.count(), 1, "the open draft is in the list, selected");
  assert.equal(await page.getByText("Os harnesses que você abrir ou criar aparecem aqui.").count(), 0, "the list is not blank");

  // No zoom strip and no file footer competing with the empty card.
  assert.equal(await page.getByRole("button", { name: /zoom/i }).count(), 0, "no zoom controls on an empty canvas");
  assert.equal(await page.getByRole("button", { name: "Validar" }).count(), 0, "no file footer on an empty canvas");
  assert.equal(await page.getByText("Arquivo", { exact: true }).count(), 1, "the one Arquivo is the menu in the header");

  // File actions live in one menu, each named for what it does.
  await page.getByRole("button", { name: "Arquivo", exact: true }).click();
  for (const name of ["Abrir harness incluído", "Salvar como…", "Descartar", "Excluir rascunho"]) {
    await page.getByRole("menuitem", { name }).waitFor();
  }
  assert.equal(await page.getByRole("button", { name: "Salvar como…" }).count(), 0, "file actions are not loose buttons");
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });

  // The header is one row: back and save sit on the same line, with the panel closed and open.
  const sameRow = async (label) => {
    const back = await page.getByRole("button", { name: "Voltar ao Studio" }).boundingBox();
    const save = await page.getByRole("button", { name: "Salvar", exact: true }).boundingBox();
    assert.ok(Math.abs(back.y - save.y) < 8, `${label}: back and save share a row (${back.y} vs ${save.y})`);
    assert.ok(save.x + save.width <= 1440, `${label}: save is inside the window`);
    // One bar, not two: running sits on the same row as back and save.
    const run = await page.getByRole("button", { name: "Executar", exact: true }).boundingBox();
    assert.ok(Math.abs(run.y - save.y) < 8, `${label}: Executar shares the row with save (${run.y} vs ${save.y})`);
    assert.equal(await page.locator("section[aria-label]").filter({ has: page.getByRole("button", { name: "Executar", exact: true }) }).count(), 0, `${label}: no second bar for the run controls`);
  };
  await sameRow("panel closed");

  await page.getByRole("button", { name: "Pedir ao Nilo", exact: true }).click();
  await page.getByRole("tab", { name: "Nilo", selected: true }).waitFor();
  const composer = page.getByRole("textbox", { name: "Pedido ao Nilo" });
  await composer.waitFor();
  await page.getByText("Monte o fluxo conversando").waitFor();
  const panelText = await page.locator("#oh-dock").textContent();
  for (const english of [/Describe the change/, /Enter to send/, /Build the graph/, /No provider/, /Inspector/, /Providers/, /[Pp]rovider\b/, /Ligar/, /Anthropic/]) {
    assert.doesNotMatch(panelText, english, `panel has no English: ${english}`);
  }
  assert.equal(await composer.getAttribute("placeholder"), "Descreva o que este harness deve fazer…", "the composer asks for what the harness should do");

  // With the panel open the canvas card does not ask a second time: Conectar is the one primary until there is
  // a connection or the offline switch is on.
  assert.equal(await page.getByRole("button", { name: "Pedir ao Nilo", exact: true }).count(), 0, "the card does not repeat asking Nilo");
  assert.deepEqual(await primaries(page), ["Conectar"], "one primary with the panel open and no connection");

  // No connection is a notice at the top, with Connect (the person picks the provider) and the offline switch;
  // Enviar waits for one of them and never names a provider.
  assert.match(panelText, /Nenhuma conexão/);
  const dock = page.locator("#oh-dock");
  await dock.getByRole("button", { name: "Conectar", exact: true }).waitFor();
  const send = dock.getByRole("button", { name: "Enviar", exact: true });
  await composer.fill("montar um fluxo de revisão");
  assert.equal(await send.isDisabled(), true, "Enviar is off until there is a connection or the offline switch is on");
  assert.doesNotMatch((await send.getAttribute("class")) ?? "", /(^|\s)bg-signal-fill/, "and it does not look like the primary while it waits");
  assert.match(await dock.textContent(), /Conecte um provedor ou use sem conexão para enviar/);
  const offline = dock.getByRole("button", { name: "Usar sem conexão" });
  assert.equal(await offline.getAttribute("aria-pressed"), "false");
  await offline.click();
  assert.equal(await offline.getAttribute("aria-pressed"), "true");
  assert.equal(await send.isDisabled(), false, "Usar sem conexão confirms sending");
  assert.deepEqual(await primaries(page), ["Enviar"], "Enviar becomes the one primary once a path exists");
  await composer.fill("");
  assert.equal(await send.isDisabled(), true, "and an empty field still cannot be sent");
  await sameRow("panel open");
  assert.equal(errors.length, 0, errors.join("; "));
  await context.close();
}

// 390: the list is folded into a drawer, so the stage carries the way to start.
{
  const { context, page } = await open({ width: 390, height: 844 });
  await page.locator("#oh-main").getByRole("button", { name: "Começar em branco", exact: true }).waitFor();
  await context.close();
}

await browser.close();
assert.deepEqual(errors, []);
console.log("PASS: Studio in Portuguese: one way to start, header on one row, empty canvas with next steps, Nilo panel without English.");