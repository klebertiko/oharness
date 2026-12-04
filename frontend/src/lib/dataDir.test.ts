import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { APP_IDENTIFIER, readSidecarTokenForDev, resolveDataDir } from "./dataDir";

const scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function scratch(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-data-dir-"));
  scratchDirs.push(dir);
  return dir;
}

it("uses OH_DATA_DIR when set to an absolute path", () => {
  const root = path.join(scratch(), "custom-data");
  expect(resolveDataDir({ env: { OH_DATA_DIR: root } })).toBe(root);
});

it("rejects a relative OH_DATA_DIR", () => {
  expect(() => resolveDataDir({ env: { OH_DATA_DIR: "relative/data" } })).toThrow(/absolute/);
});

it("defaults to LOCALAPPDATA/dev.oharness.app on Windows", () => {
  const local = path.join(scratch(), "Local");
  expect(
    resolveDataDir({
      env: { LOCALAPPDATA: local },
      platform: "win32",
      homedir: path.join(scratch(), "home"),
    }),
  ).toBe(path.join(local, APP_IDENTIFIER));
});

it("defaults to Application Support on macOS and XDG on Linux", () => {
  const home = path.join(scratch(), "home");
  expect(resolveDataDir({ env: {}, platform: "darwin", homedir: home })).toBe(
    path.join(home, "Library", "Application Support", APP_IDENTIFIER),
  );
  const xdg = path.join(scratch(), "xdg");
  expect(resolveDataDir({ env: { XDG_DATA_HOME: xdg }, platform: "linux", homedir: home })).toBe(
    path.join(xdg, APP_IDENTIFIER),
  );
});

it("reads the unified sidecar.token under resolveDataDir", () => {
  const data = path.join(scratch(), "data");
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, "sidecar.token"), "unified-token\n", "utf-8");
  expect(readSidecarTokenForDev({ env: { OH_DATA_DIR: data } })).toBe("unified-token");
});

it("falls back to the legacy OHarness path when the unified token is absent", () => {
  const local = path.join(scratch(), "Local");
  const legacy = path.join(local, "OHarness");
  fs.mkdirSync(legacy, { recursive: true });
  fs.writeFileSync(path.join(legacy, "sidecar.token"), "legacy-token\n", "utf-8");
  const data = path.join(scratch(), "data");
  expect(
    readSidecarTokenForDev({
      env: { OH_DATA_DIR: data, LOCALAPPDATA: local },
      platform: "win32",
      homedir: path.join(scratch(), "home"),
    }),
  ).toBe("legacy-token");
});

it("prefers the unified token over the legacy file", () => {
  const data = path.join(scratch(), "data");
  const local = path.join(scratch(), "Local");
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(local, "OHarness"), { recursive: true });
  fs.writeFileSync(path.join(data, "sidecar.token"), "new\n", "utf-8");
  fs.writeFileSync(path.join(local, "OHarness", "sidecar.token"), "old\n", "utf-8");
  expect(
    readSidecarTokenForDev({
      env: { OH_DATA_DIR: data, LOCALAPPDATA: local },
      platform: "win32",
    }),
  ).toBe("new");
});

it("returns empty when neither token file exists", () => {
  const missing = path.join(scratch(), "missing");
  const local = path.join(scratch(), "Local");
  expect(
    readSidecarTokenForDev({
      env: { OH_DATA_DIR: missing, LOCALAPPDATA: local },
      platform: "win32",
      homedir: path.join(scratch(), "home"),
    }),
  ).toBe("");
});
