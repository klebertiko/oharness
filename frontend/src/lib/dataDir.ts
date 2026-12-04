/**
 * Where OHarness keeps on-disk data — Node mirror of `backend/data_dir.py`.
 *
 * Keep `APP_IDENTIFIER` equal to `identifier` in `src-tauri/tauri.conf.json`
 * and to `APP_IDENTIFIER` in `backend/data_dir.py`.
 *
 * `OH_DATA_DIR` when set (must be absolute); otherwise the platform default
 * named after the app identifier. Does not create anything.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const APP_IDENTIFIER = "dev.oharness.app";

export type ResolveDataDirEnv = {
  OH_DATA_DIR?: string;
  LOCALAPPDATA?: string;
  XDG_DATA_HOME?: string;
  HOME?: string;
};

export type ResolveDataDirOptions = {
  env?: ResolveDataDirEnv;
  platform?: NodeJS.Platform;
  homedir?: string;
};

function absolute(name: string, value: string): string {
  if (!path.isAbsolute(value)) {
    throw new Error(`${name} must be an absolute path`);
  }
  return value;
}

/** Same resolution as `backend.data_dir.resolve_data_dir(..., create=False)`. */
export function resolveDataDir(options: ResolveDataDirOptions = {}): string {
  const env = options.env ?? process.env;
  const configured = (env.OH_DATA_DIR || "").trim();
  if (configured) {
    return absolute("OH_DATA_DIR", configured);
  }

  const system = options.platform ?? process.platform;
  const home = options.homedir ?? os.homedir();
  let base: string;
  if (system === "win32") {
    const local = (env.LOCALAPPDATA || "").trim();
    base = local ? absolute("LOCALAPPDATA", local) : path.join(home, "AppData", "Local");
  } else if (system === "darwin") {
    base = path.join(home, "Library", "Application Support");
  } else {
    const xdg = (env.XDG_DATA_HOME || "").trim();
    base = xdg ? absolute("XDG_DATA_HOME", xdg) : path.join(home, ".local", "share");
  }
  return path.join(base, APP_IDENTIFIER);
}

function legacySidecarTokenPath(options: ResolveDataDirOptions = {}): string {
  const env = options.env ?? process.env;
  const system = options.platform ?? process.platform;
  const home = options.homedir ?? os.homedir();
  if (system === "win32") {
    const local = (env.LOCALAPPDATA || "").trim();
    const base = local ? absolute("LOCALAPPDATA", local) : path.join(home, "AppData", "Local");
    return path.join(base, "OHarness", "sidecar.token");
  }
  return path.join(home, "OHarness", "sidecar.token");
}

/**
 * Dev-only: read the sidecar bearer token for baking into `next dev`.
 * Prefers `{resolveDataDir()}/sidecar.token`; falls back to the pre-unification
 * path when the new file is absent (so an older sidecar still running still works).
 */
export function readSidecarTokenForDev(options: ResolveDataDirOptions = {}): string {
  const candidates = [path.join(resolveDataDir(options), "sidecar.token"), legacySidecarTokenPath(options)];
  for (const tokenPath of candidates) {
    try {
      return fs.readFileSync(tokenPath, "utf-8").trim();
    } catch {
      // try the next candidate
    }
  }
  return "";
}
