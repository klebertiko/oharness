/**
 * First-session screenshots against the static export in out/ (build first).
 * Every sidecar call is stubbed. Used for the before/after images of Tela 2.
 *
 *   node scripts/capture-onboarding.mjs <out-dir> [label]
 *
 * Writes <out-dir>/<label>-<screen>-<theme>-1440x900.png for the empty Chats
 * home (one connection still off), the same home with no connections, a ready
 * connection, the wait while the connections load, and the sidecar offline.
 */
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(frontend, "out");
const target = process.argv[2];
const label = process.argv[3] || "shot";
if (!target) {
  console.error("usage: node scripts/capture-onboarding.mjs <out-dir> [label]");
  process.exit(2);
}
if (!existsSync(join(out, "index.html"))) {
  console.error("out/ has no index.html: run npm run build first.");
  process.exit(1);
}
mkdirSync(target, { recursive: true });

const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".txt": "text/plain", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
};

function serve(pathname) {
  const file = resolve(out, "." + decodeURIComponent(pathname));
  if (file !== out && !file.startsWith(out + sep)) return null;
  for (const c of [file, file + ".html", join(file, "index.html")]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return join(out, "index.html");
}

const server = createServer((req, res) => {
  const file = serve(new URL(req.url, "http://localhost").pathname);
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}`;
const API = "http://127.0.0.1:18099";

const usage = { totalTokens: 0, totalCostUsd: 0, unpricedTokens: 0, budget: { limitUsd: null, spentUsd: 0, remainingUsd: null, pct: null, state: "unset" }, byConnection: [], bySource: [] };
const common = {
  "GET /health": { status: "ok" },
  "GET /cowork/projects": { projects: [] },
  "GET /providers/clis": { clis: [] },
  "GET /providers/diagnostics": { app: { version: "0.0.1", os: "Windows" }, connections: [] },
  "GET /bundles/examples": { examples: [] },
  "GET /harnesses/": [],
  "GET /flow/config": { enabled: false },
  "GET /usage/summary": usage,
};
const ollama = { id: "ollama-local", provider: "ollama", label: "Ollama", residence: "local", endpoint: "http://127.0.0.1:11434", enabled: false, secretRef: null };
const ready = { ...ollama, enabled: true, health: "live", defaultModel: "llama3.2", detail: "Reachable." };
const screens = [
  { id: "chats", connections: [ollama] },
  { id: "setup", connections: [] },
  { id: "ready", connections: [ready] },
  // The connections request never answers: the screen shows the wait.
  { id: "loading", hang: true },
  // The connections request fails: the screen says the app is offline.
  { id: "offline", fail: true },
];

const launch = process.env.OHM_BROWSER_EXECUTABLE
  ? { executablePath: process.env.OHM_BROWSER_EXECUTABLE, headless: true }
  : { channel: process.env.OHM_BROWSER_CHANNEL || "msedge", headless: true };
const browser = await chromium.launch(launch);

for (const theme of ["dark", "light"]) {
  for (const s of screens) {
    const stubs = { ...common, "GET /providers/connections": { connections: s.connections ?? [] } };
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block", locale: "pt-BR" });
    await context.addInitScript(([t, api]) => {
      try {
        localStorage.setItem("oharness-theme", t);
        localStorage.setItem("oharness-locale", "pt-BR");
      } catch { /* storage blocked */ }
      window.__OH_API__ = api;
    }, [theme, API]);
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === base) return route.continue();
      if (url.origin !== API) return route.abort();
      const key = `${route.request().method()} ${url.pathname}`;
      if (key === "GET /providers/connections" && s.hang) return new Promise(() => undefined);
      if (key === "GET /providers/connections" && s.fail) return route.abort("connectionrefused");
      if (key in stubs) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stubs[key]) });
      return route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"not stubbed"}' });
    });
    const page = await context.newPage();
    await page.goto(base + "/", { waitUntil: s.hang ? "domcontentloaded" : "networkidle" });
    await page.waitForTimeout(s.hang ? 1500 : 800);
    await page.locator("h1").first().waitFor({ timeout: 8000 }).catch(() => undefined);
    const file = join(target, `${label}-${s.id}-${theme}-1440x900.png`);
    await page.screenshot({ path: file });
    console.log(file);
    await context.close();
  }
}
await browser.close();
server.close();
