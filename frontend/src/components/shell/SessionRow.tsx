"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Trash2 } from "lucide-react";

import { Button } from "@/components/ui";
import { useI18n } from "@/i18n/store";
import type { MessageKey } from "@/i18n/translate";
import { cn } from "@/lib/utils";
import { useThreadStore, type Thread } from "@/store/threadStore";

/**
 * One session in the sidebar: the title opens it, the trailing button opens
 * rename / archive / delete. Delete asks first and focuses Cancel. Unread and
 * "needs you" markers carry a word for screen readers, never colour alone.
 */
export function SessionRow({ thread, active, onSelect, unread = false, pending = false }: { thread: Thread; active: boolean; onSelect: () => void; unread?: boolean; pending?: boolean }) {
  const { t, date } = useI18n();
  const renameThread = useThreadStore((s) => s.renameThread);
  const archiveThread = useThreadStore((s) => s.archiveThread);
  const restoreThread = useThreadStore((s) => s.restoreThread);
  const deleteThread = useThreadStore((s) => s.deleteThread);

  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [draft, setDraft] = useState(thread.title);
  const titleId = useId();
  const rowRef = useRef<HTMLLIElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const closeMenu = useCallback((refocus = true) => {
    setMenuOpen(false);
    setConfirmingDelete(false);
    if (refocus) moreRef.current?.focus();
  }, []);

  // Outside press and Escape close the menu; focus goes back to its button.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!rowRef.current?.contains(e.target as Node)) closeMenu(false);
    };
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") closeMenu();
    };
    // Defer binding so the click that opened the menu can't immediately close it.
    const id = window.setTimeout(() => {
      document.addEventListener("pointerdown", onDown);
      document.addEventListener("keydown", onEsc);
    }, 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onEsc);
    };
  }, [menuOpen, closeMenu]);

  // Opening the menu moves focus to its first item; the delete confirmation
  // focuses Cancel, the safe default.
  useEffect(() => {
    if (!menuOpen) return;
    const target = confirmingDelete ? menuRef.current?.querySelector<HTMLElement>("[data-cancel]") : menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    target?.focus();
  }, [menuOpen, confirmingDelete]);

  useEffect(() => {
    if (editing) {
      setDraft(thread.title);
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing, thread.title]);

  const commitRename = () => {
    const next = draft.trim();
    if (next && next !== thread.title) renameThread(thread.id, next);
    setEditing(false);
  };

  const onMenuKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[to].focus();
  };

  return (
    <li ref={rowRef} className="group/row relative">
      {editing ? (
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename();
            if (e.key === "Escape") setEditing(false);
          }}
          aria-label={t("chat.threads.nameAria")}
          className="h-control-lg w-full rounded-control border border-line-strong bg-sub-200 px-2.5 text-title text-ink focus-visible:border-signal"
        />
      ) : (
        <button
          type="button"
          data-thread-row={thread.id}
          onClick={onSelect}
          aria-current={active ? "true" : undefined}
          className={cn(
            "oh-focus-inner flex min-h-control-lg w-full items-center gap-2 rounded-control px-2.5 py-1.5 pr-9 text-left transition-colors",
            active ? "bg-sub-200 shadow-selected" : "hover:bg-sub-200",
          )}
        >
          <span id={titleId} className={cn("min-w-0 flex-1 truncate text-title", active ? "text-ink" : "text-ink-dim")}>{thread.title}</span>
          {unread && (
            <span className="shrink-0 text-meta text-signal-text">
              •<span className="sr-only"> {t("shell.sessions.unread")}</span>
            </span>
          )}
          {pending && (
            <span className="shrink-0 text-meta text-warn-text">
              ●<span className="sr-only"> {t("shell.sessions.pending")}</span>
            </span>
          )}
          <span className="t-meta shrink-0 text-ink-mute group-focus-within/row:hidden group-hover/row:hidden">{relativeTime(thread.updatedAt, t, date)}</span>
        </button>
      )}

      {!editing && (
        <Button
          ref={moreRef}
          iconOnly
          size="sm"
          variant="ghost"
          aria-label={t("chat.threads.actionsAria")}
          aria-describedby={titleId}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
          icon={<MoreHorizontal size={15} strokeWidth={1.8} aria-hidden />}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 aria-expanded:opacity-100 max-sm:opacity-100"
        />
      )}

      {menuOpen && (
        <div ref={menuRef} onKeyDown={onMenuKeyDown} className="oh-float absolute right-1.5 top-[calc(100%-2px)] z-40 w-46 p-1" role="menu" aria-label={t("chat.threads.menuAria", { title: thread.title })}>
          {confirmingDelete ? (
            <div className="px-2 py-1.5" role="group" aria-label={t("chat.threads.confirmAria")}>
              <p className="pb-2 text-body text-ink-dim">{t("chat.threads.confirmBody")}</p>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    deleteThread(thread.id);
                    closeMenu(false);
                  }}
                >
                  {t("chat.threads.deleteChat")}
                </Button>
                <Button size="sm" data-cancel onClick={() => closeMenu()}>
                  {t("common.cancel")}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <MenuItem icon={Pencil} onClick={() => { setEditing(true); closeMenu(false); }}>
                {t("chat.threads.rename")}
              </MenuItem>
              {thread.archived ? (
                <MenuItem icon={ArchiveRestore} onClick={() => { restoreThread(thread.id); closeMenu(false); }}>
                  {t("chat.threads.restore")}
                </MenuItem>
              ) : (
                <MenuItem icon={Archive} onClick={() => { archiveThread(thread.id); closeMenu(false); }}>
                  {t("chat.threads.archive")}
                </MenuItem>
              )}
              <MenuItem icon={Trash2} danger onClick={() => setConfirmingDelete(true)}>
                {t("chat.threads.delete")}
              </MenuItem>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function MenuItem({ icon: Icon, children, onClick, danger = false }: { icon: typeof Pencil; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        "oh-focus-inner flex min-h-control-md w-full items-center gap-2 rounded-control px-2 py-1 text-left text-body font-medium transition-colors max-sm:min-h-control-lg",
        danger ? "text-fault-text hover:bg-sub-200" : "text-ink-dim hover:bg-sub-200 hover:text-ink",
      )}
    >
      <Icon size={13} strokeWidth={1.8} aria-hidden />
      {children}
    </button>
  );
}

const DAY = 86_400_000;

export function groupByRecency(threads: Thread[]): { label: MessageKey; items: Thread[] }[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const buckets: { label: MessageKey; items: Thread[] }[] = [
    { label: "chat.threads.today", items: [] },
    { label: "chat.threads.yesterday", items: [] },
    { label: "chat.threads.week", items: [] },
    { label: "chat.threads.older", items: [] },
  ];
  for (const t of threads) {
    if (t.updatedAt >= startOfToday) buckets[0].items.push(t);
    else if (t.updatedAt >= startOfToday - DAY) buckets[1].items.push(t);
    else if (t.updatedAt >= startOfToday - 7 * DAY) buckets[2].items.push(t);
    else buckets[3].items.push(t);
  }
  return buckets.filter((b) => b.items.length > 0);
}

function relativeTime(ts: number, t: (key: MessageKey, vars?: Record<string, string | number>) => string, date: (d: number, options?: Intl.DateTimeFormatOptions) => string): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return t("chat.time.now");
  if (diff < 3_600_000) return t("chat.time.minutes", { n: Math.floor(diff / 60_000) });
  if (diff < DAY) return t("chat.time.hours", { n: Math.floor(diff / 3_600_000) });
  if (diff < 7 * DAY) return t("chat.time.days", { n: Math.floor(diff / DAY) });
  try {
    return date(ts, { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}
