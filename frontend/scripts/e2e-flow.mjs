/**
 * Flow co-flow chrome (S6): axe on both themes with Flow off and on, after
 * the enter transition settles. Stubs /flow/config so the switch can toggle
 * without a live sidecar. If Playwright is unavailable in the environment,
 * leave this file written and record that in the session summary.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
import { settleForAxe } from "./axe-settle.mjs";

const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const fixture = JSON.parse(readFileSync("src/lib/fixtures/ohm-roundtrip.json", "utf8"));
const base = process.env.OHM_E2E_URL || "http://127.0.0.1:3000";
const API = "http://127.0.0.1:18099";

let flowEnabled = false;
const stubs = {
  "GET /health": { status: "ok" },
  "GET /bundles/default": fixture,
  "GET /cowork/projects": { projects: [] },
  "GET /harnesses/": [],
  "GET /bundles/examples": { examples: [] },
  "GET /providers/clis": { clis: [] },
  "GET /providers/connections": { connections: [] },
  "GET /usage/summary": {
    totalTokens: 0,
    totalCostUsd: 0,
    unpricedTokens: 0,
    budget: { limitUsd: null, spentUsd: 0, remainingUsd: null, pct: null, state: "unset" },
    byConnection: [],
    bySource: [],
  },
};

const launch = process.env.OHM_BROWSER_EXECUTABLE
  ? { executablePath: process.env.OHM_BROWSER_EXECUTABLE, headless: true }
  : { channel: process.env.OHM_BROWSER_CHANNEL || "msedge", headless: true };

const browser = await chromium.launch(launch);
let checked = 0;
try {
  for (const theme of ["dark", "light"]) {
    for (const wantOn of [false, true]) {
      flowEnabled = false;
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        serviceWorkers: "block",
        reducedMotion: "reduce",
      });
      await context.addInitScript(([t, api]) => {
        try {
          localStorage.setItem("oharness-theme", t);
        } catch {
          /* storage blocked */
        }
        window.__OH_API__ = api;
      }, [theme, API]);
      await context.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin === new URL(base).origin) return route.continue();
        const key = `${route.request().method()} ${url.pathname}`;
        if (url.origin !== API) return route.fulfill({ status: 404, body: "{}" });
        if (url.pathname === "/flow/config") {
          if (route.request().method() === "PUT") {
            try {
              const body = JSON.parse(route.request().postData() || "{}");
              flowEnabled = Boolean(body.enabled);
            } catch {
              flowEnabled = wantOn;
            }
          }
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({ enabled: flowEnabled, updated_at: "2026-01-01T00:00:00Z" }),
          });
        }
        if (!(key in stubs)) return route.fulfill({ status: 404, body: "{}" });
        return route.fulfill({ contentType: "application/json", body: JSON.stringify(stubs[key]) });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      await page.goto(base, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-flow-switch], [role="switch"][aria-label="Flow"]');
      if (wantOn) {
        await page.getByRole("switch", { name: "Flow" }).click();
        await page.waitForFunction(() => document.querySelector(".oh-shell")?.getAttribute("data-flow") === "on");
      } else {
        await page.waitForFunction(() => document.querySelector(".oh-shell")?.getAttribute("data-flow") === "off");
      }
      await settleForAxe(page);
      await page.addScriptTag({ content: axeSource });
      const v = await page.evaluate(async () =>
        (
          await window.axe.run(document, {
            runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"],
          })
        ).violations.map((x) => x.id),
      );
      const label = `flow ${wantOn ? "on" : "off"} ${theme}`;
      assert.deepEqual(v, [], `${label}: axe`);
      const attr = await page.locator(".oh-shell").getAttribute("data-flow");
      assert.equal(attr, wantOn ? "on" : "off", `${label}: data-flow`);
      checked += 1;
      await context.close();
    }
  }
  console.log(`e2e-flow: ${checked} checks ok`);
} finally {
  await browser.close();
}
