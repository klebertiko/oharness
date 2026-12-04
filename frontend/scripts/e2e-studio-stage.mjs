/**
 * Studio stage and editor in Portuguese (screen 3 of #590): one way to start a
 * harness, no English left in the editor, the header on one row, an empty
 * canvas that offers real next steps, and the Nilo panel opened from it.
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

// 1440: the list is docked, so the stage must not offer a second "Novo harness".
{
  const { context, page } = await open({ width: 1440, height: 900 });
  await leavePeek(page);
  await page.getByRole("heading", { level: 1, name: "Studio" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Novo harness", exact: true }).count(), 1, "one Novo harness on the Studio screen");
  assert.equal(await page.locator("#oh-main").getByRole("button", { name: "Novo harness", exact: true }).count(), 0, "the stage does not repeat it");
  assert.equal(await page.getByRole("button", { name: "Pesquisa e revisão" }).count(), 1, "the ideas are offered");

  await page.getByRole("button", { name: "Novo harness", exact: true }).click();
  await page.getByText("Este harness ainda não tem blocos").waitFor();
  for (const name of ["Pedir ao Nilo", "Adicionar bloco", "Abrir arquivo .ohm"]) {
    await page.getByRole("button", { name, exact: true }).waitFor();
  }
  const text = await page.locator(".oh-shell").textContent();
  for (const english of [/This canvas/, /Untitled/, /Add a block/, /Blocks list/, /Ask Nilo/, /Bundle\b/, /Export \.ohm/, /Import \.ohm/]) {
    assert.doesNotMatch(text, english, `no English left: ${english}`);
  }

  // The header is one row: back and save sit on the same line, with the panel closed and open.
  const sameRow = async (label) => {
    const back = await page.getByRole("button", { name: "Voltar ao Studio" }).boundingBox();
    const save = await page.getByRole("button", { name: "Salvar", exact: true }).boundingBox();
    assert.ok(Math.abs(back.y - save.y) < 8, `${label}: back and save share a row (${back.y} vs ${save.y})`);
    assert.ok(save.x + save.width <= 1440, `${label}: save is inside the window`);
  };
  await sameRow("panel closed");

  await page.getByRole("button", { name: "Pedir ao Nilo", exact: true }).click();
  await page.getByRole("tab", { name: "Nilo", selected: true }).waitFor();
  await page.getByRole("textbox", { name: "Perguntar ao Nilo" }).waitFor();
  await page.getByText("Monte o fluxo conversando").waitFor();
  const panelText = await page.locator("#oh-dock").textContent();
  for (const english of [/Describe the change/, /Enter to send/, /Build the graph/, /No provider/, /Inspector/]) {
    assert.doesNotMatch(panelText, english, `panel has no English: ${english}`);
  }
  await sameRow("panel open");
  assert.equal(errors.length, 0, errors.join("; "));
  await context.close();
}

// 390: the list is folded into a drawer, so the stage carries the way to start.
{
  const { context, page } = await open({ width: 390, height: 844 });
  await page.locator("#oh-main").getByRole("button", { name: "Novo harness", exact: true }).waitFor();
  await context.close();
}

await browser.close();
assert.deepEqual(errors, []);
console.log("PASS: Studio in Portuguese: one way to start, header on one row, empty canvas with next steps, Nilo panel without English.");