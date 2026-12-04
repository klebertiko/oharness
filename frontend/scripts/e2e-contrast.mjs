/**
 * Contrast of the Studio states in both themes (screen 3 of #590): every text on the stage, the empty editor and
 * with the Nilo panel open reads at 4.5:1 or better, disabled controls included. Run through scripts/run-e2e.mjs.
 */
import { createRequire } from "node:module";
import { leavePeek } from "./destination.mjs";
import { lowContrast } from "./contrast.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.OHM_E2E_URL || "http://127.0.0.1:3000";
const API = "http://127.0.0.1:18099";
const stubs = {
  "GET /health": { status: "ok" }, "GET /cowork/projects": { projects: [] }, "GET /providers/clis": { clis: [] },
  "GET /providers/connections": { connections: [] }, "GET /bundles/examples": { examples: [] }, "GET /harnesses/": [],
  "GET /flow/config": { enabled: false },
  "GET /usage/summary": { totalTokens: 0, totalCostUsd: 0, unpricedTokens: 0, budget: { limitUsd: null, spentUsd: 0, remainingUsd: null, pct: null, state: "unset" }, byConnection: [], bySource: [] },
};
const launch = process.env.OHM_BROWSER_EXECUTABLE
  ? { executablePath: process.env.OHM_BROWSER_EXECUTABLE, headless: true }
  : { channel: process.env.OHM_BROWSER_CHANNEL || "msedge", headless: true };
const browser = await chromium.launch(launch);
let bad = 0;
for (const theme of ["dark", "light"]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block", locale: "pt-BR" });
  await context.addInitScript(([t, api]) => {
    try { localStorage.setItem("oharness-theme", t); localStorage.setItem("oharness-locale", "pt-BR"); } catch { /* storage blocked */ }
    window.__OH_API__ = api;
  }, [theme, API]);
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== API) return route.abort();
    const key = `${route.request().method()} ${url.pathname}`;
    if (key in stubs) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stubs[key]) });
    return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
  const page = await context.newPage();
  await page.goto(base + "/studio", { waitUntil: "networkidle" });
  await leavePeek(page);
  const report = async (state) => {
    for (const hit of await lowContrast(page, { scope: ".oh-shell" })) {
      bad += 1;
      console.log(`${theme} / ${state}: ${hit.ratio}:1  "${hit.text}"  <${hit.tag}> ${hit.cls}`);
    }
  };
  await report("stage");
  await page.getByRole("button", { name: "Começar em branco", exact: true }).click();
  await page.getByText("Este harness ainda não tem blocos").waitFor();
  await report("empty editor");
  await page.getByRole("button", { name: "Pedir ao Nilo" }).first().click();
  await page.getByRole("textbox", { name: "Pedido ao Nilo" }).waitFor();
  await report("panel open");
  await context.close();
}
await browser.close();
console.log(bad ? `${bad} texts under 4.5:1` : "PASS: every text reads at 4.5:1 or better");
process.exit(bad ? 1 : 0);