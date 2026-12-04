/**
 * Browser-safe label for the default on-disk data folder.
 * Mirrors the identifier and platform layout of `lib/dataDir.ts`
 * without importing Node APIs (this module is used in the Settings screen).
 */
export const APP_DATA_FOLDER = "dev.oharness.app";

export type OsFamily = "windows" | "mac" | "linux";

/** Map a browser user-agent / platform string to a coarse OS family. */
export function detectOsFamily(userAgent: string, platform?: string): OsFamily {
  const p = (platform ?? "").toLowerCase();
  const ua = userAgent.toLowerCase();
  if (p.includes("win") || ua.includes("windows")) return "windows";
  if (p.includes("mac") || ua.includes("mac")) return "mac";
  return "linux";
}

/** Documented default path. Does not read the disk or invent a live override. */
export function defaultDataDirLabel(os: OsFamily): string {
  if (os === "windows") return `%LOCALAPPDATA%\\${APP_DATA_FOLDER}`;
  if (os === "mac") return `~/Library/Application Support/${APP_DATA_FOLDER}`;
  return `~/.local/share/${APP_DATA_FOLDER}`;
}
