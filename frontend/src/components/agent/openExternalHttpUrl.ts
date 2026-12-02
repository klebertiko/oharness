/**
 * Open an http(s) URL outside the app. In the Tauri webview, target=_blank is
 * denied; the shell plugin opens the system browser. On the web, the caller
 * keeps the normal <a target="_blank" rel="noopener noreferrer"> path.
 */

import { safeHref } from "./safeMarkdown";

type ShellOpen = (url: string) => Promise<void>;

export function isTauriShell(): boolean {
  if (typeof window === "undefined") return false;
  const g = window as unknown as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return g.__TAURI_INTERNALS__ !== undefined || g.__TAURI__ !== undefined;
}

async function loadShellOpen(): Promise<ShellOpen | null> {
  try {
    const mod = (await import("@tauri-apps/plugin-shell")) as { open?: ShellOpen };
    return typeof mod.open === "function" ? mod.open : null;
  } catch {
    return null;
  }
}

/** Opens only http(s) URLs that pass safeHref. No-op when not in Tauri. */
export async function openExternalHttpUrl(raw: string): Promise<boolean> {
  const href = safeHref(raw);
  if (!href) return false;
  if (!isTauriShell()) return false;
  const open = await loadShellOpen();
  if (!open) return false;
  await open(href);
  return true;
}
