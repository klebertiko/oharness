/**
 * Peek of the folded session list, and the center width with the right panel
 * open (QA on #594). At 1440px the open Nilo panel folds the list into the
 * icon strip; hovering the strip must show the list (pointer-events: auto) so
 * a click on a session lands. At 1440px the default panel (320) keeps the list
 * open and #oh-main is 784px (1440 - 336 - 320). Peek is exercised at 1024px,
 * where the list is already folded into the strip.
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
const id = "sess-peek";
const threads = JSON.stringify({
  state: {
    threads: [{ id, title: "Peek session", createdAt: 1, updatedAt: 2, archived: false }],
    activeThreadId: null,
    messagesByThread: { [id]: [{ id: "m1", role: "user", content: "Hello from the peek session", createdAt: 1 }] },
  },
  version: 3,
});

const launch = process.env.OHM_BROWSER_EXECUTABLE
  ? { executablePath: process.env.OHM_BROWSER_EXECUTABLE, headless: true }
  : { channel: process.env.OHM_BROWSER_CHANNEL || "msedge", headless: true };
const browser = await chromium.launch(launch);
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
await context.addInitScript((payload) => {
  try { localStorage.setItem("oh.threads.v1", payload); } catch { /* storage blocked */ }
  window.__OH_API__ = "http://127.0.0.1:18099";
}, threads);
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
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

await page.goto(base, { waitUntil: "networkidle" });
await page.getByRole("button", { name: "Studio", exact: true }).first().click();
await leavePeek(page);
await page.getByRole("button", { name: "New harness" }).first().click();
await page.getByRole("button", { name: "Build with Nilo" }).first().click();
await page.locator("#oh-dock").waitFor();
await page.waitForFunction(() => Math.round(document.getElementById("oh-sidebar")?.getBoundingClientRect().width ?? 0) === 336);

const main = await page.evaluate(() => Math.round(document.getElementById("oh-main").getBoundingClientRect().width));
assert.equal(main, 784, `#oh-main should be 784px at 1440 with the default panel (1440 - 336 - 320), got ${main}`);

// Peek lives on the folded strip; 1024px is already in that mode, and Chats
// owns the session list (Studio's list is harnesses).
await page.setViewportSize({ width: 1024, height: 900 });
await page.getByRole("button", { name: "Chats", exact: true }).first().click();
await leavePeek(page);
await page.waitForFunction(() => Math.round(document.getElementById("oh-sidebar")?.getBoundingClientRect().width ?? 0) === 72);

const peek = page.locator(".oh-peek");
assert.equal(await peek.isVisible(), false, "peek stays closed until hover");
// A mouse click on a strip icon must not keep the peek open over the center.
// Do not call main.focus(): that would hide the regression this checks.
await page.locator(".oh-peek-host").getByRole("button", { name: "Studio", exact: true }).click();
const mid = await page.locator("#oh-main").boundingBox();
await page.mouse.move(Math.round(mid.x + mid.width / 2), Math.round(mid.y + 40));
await peek.waitFor({ state: "hidden" });
const hit = await page.evaluate(() => {
  const el = document.elementFromPoint(200, 200);
  return el?.closest("#oh-main") != null;
});
assert.equal(hit, true, "a click at x≈200 must hit #oh-main, not the peek");
await page.mouse.click(200, 200);

// Tab from the last strip icon must enter the peek; Esc must close it and return focus.
// Do not call main.focus(): that would hide a focus-trap regression.
const settings = page.locator("#oh-sidebar").getByRole("button", { name: /^(Settings|Ajustes)$/ });
const providers = page.locator("#oh-sidebar").getByRole("button", { name: "Providers", exact: true });
await providers.focus();
await page.keyboard.press("Tab");
assert.equal(await settings.evaluate((el) => el === document.activeElement), true, "Tab from Providers lands on Settings");
await page.keyboard.press("Tab");
const tabbed = await page.evaluate(() => {
  const el = document.activeElement;
  const host = el?.closest(".oh-peek");
  return { inPeek: Boolean(host), visible: host ? getComputedStyle(host).display !== "none" : false };
});
assert.equal(tabbed.inPeek, true, "Tab from Settings lands on a control inside .oh-peek");
assert.equal(tabbed.visible, true, "peek stays visible after Tab into it");
await page.keyboard.press("Escape");
await peek.waitFor({ state: "hidden" });
const afterEsc = await page.evaluate(() => {
  const el = document.activeElement;
  return { inStrip: Boolean(el?.closest("#oh-sidebar")), inPeek: Boolean(el?.closest(".oh-peek")) };
});
assert.equal(afterEsc.inStrip, true, "Esc returns focus to the icon strip");
assert.equal(afterEsc.inPeek, false, "Esc must not leave focus in the peek");

// The Studio click above left the peek on harnesses; sessions live on Chats.
await page.getByRole("button", { name: "Chats", exact: true }).first().click();
await leavePeek(page);
await page.locator(".oh-peek-host").hover();
await peek.waitFor({ state: "visible" });
const events = await peek.evaluate((el) => getComputedStyle(el).pointerEvents);
assert.equal(events, "auto", `peek must receive the pointer, got ${events}`);
await peek.hover();
assert.equal(await peek.isVisible(), true, "peek stays open while the pointer is on the list");
await peek.getByRole("button", { name: /^Peek session/ }).click();
await page.waitForURL(new RegExp(`/s/${id}$`));
await page.getByText("Hello from the peek session").waitFor();

assert.deepEqual(errors, []);
await context.close();
await browser.close();
console.log("PASS: peek mouse, Tab into the list, Esc closes; #oh-main is 784px at 1440 with the default panel.");