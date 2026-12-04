"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Boxes, Hammer, MessagesSquare, Plug, Plus, Puzzle, Settings } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { useT } from "@/i18n/store";
import type { MessageKey } from "@/i18n/translate";
import { cn } from "@/lib/utils";
import { useThreadStore, type Thread } from "@/store/threadStore";
import { chordCaps, useIsMac } from "./keys";
import { navigate } from "./routes";
import { listSessions } from "./sessions";
import { startSession } from "./commands";
import { SessionRow, groupByRecency } from "./SessionRow";
import { useShellStore, type RailSection } from "./shellStore";

type Variant = "open" | "rail" | "drawer";

const DESTINATIONS: { id: RailSection; label: MessageKey; icon: LucideIcon; chord?: string }[] = [
  { id: "chats", label: "shell.rail.chats", icon: MessagesSquare, chord: "Alt+1" },
  { id: "forja", label: "shell.rail.forja", icon: Hammer, chord: "Alt+2" },
  { id: "studio", label: "shell.rail.studio", icon: Boxes, chord: "Alt+3" },
  { id: "plugins", label: "shell.nav.plugins", icon: Puzzle, chord: "Alt+4" },
];

const FOOTER: { id: RailSection; label: MessageKey; icon: LucideIcon; chord?: string }[] = [
  { id: "providers", label: "shell.rail.providers", icon: Plug },
  { id: "settings", label: "shell.nav.settings", icon: Settings, chord: "Alt+5" },
];

function go(section: RailSection) {
  useShellStore.getState().setSection(section);
  useShellStore.getState().setDrawerOpen(false);
}

/**
 * The one sidebar. Top to bottom: New session, the destinations, the sessions
 * (search, grouped by recency, archived folded at the end) and, at the foot,
 * Providers and Settings. The icon strip keeps New session and every destination.
 */
export function Sidebar({ variant }: { variant: Variant }) {
  const t = useT();
  const mac = useIsMac();
  const section = useShellStore((s) => s.section);
  const rail = variant === "rail";

  return (
    <div className={cn("flex h-full min-h-0 flex-col", rail ? "items-center px-1" : "px-2")}>
      <div className={cn("flex-none pt-2", rail ? "w-full" : "pb-1")}>
        <Button
          variant={rail ? "ghost" : "secondary"}
          size="md"
          iconOnly={rail}
          icon={<Plus size={16} aria-hidden />}
          aria-label={t("shell.sessions.new")}
          title={t("shell.sidebar.tooltip", { action: t("shell.sessions.new"), keys: chordCaps("Mod+N", mac).join("+") })}
          className={rail ? undefined : "w-full justify-start"}
          onClick={() => startSession()}
        >
          {rail ? null : t("shell.sessions.new")}
        </Button>
      </div>

      <nav aria-label={t("shell.rail.destinations")} className={cn("flex flex-none flex-col gap-px", rail ? "w-full items-center pt-1" : "py-1")}>
        {DESTINATIONS.map((item) => (
          <DestButton key={item.id} {...item} active={section === item.id} rail={rail} mac={mac} onClick={() => go(item.id)} />
        ))}
      </nav>

      {rail ? <div className="min-h-0 flex-1" /> : <SessionList />}

      <nav
        aria-label={t("shell.nav.utilities")}
        className={cn("flex flex-none flex-col gap-px border-t border-line-soft", rail ? "w-full items-center py-1" : "py-2")}
      >
        {FOOTER.map((item) => (
          <DestButton key={item.id} {...item} active={section === item.id} rail={rail} mac={mac} onClick={() => go(item.id)} />
        ))}
      </nav>
    </div>
  );
}

function SessionList() {
  const t = useT();
  const section = useShellStore((s) => s.section);
  const threads = useThreadStore((s) => s.threads);
  const activeId = useThreadStore((s) => s.activeThreadId);
  // Persisted sessions must not paint on the first client render: the server has none.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLElement>(null);

  const needle = query.trim().toLocaleLowerCase();
  const flags = useMemo(() => new Map(mounted ? listSessions().map((s) => [s.id, s]) : []), [threads, mounted]);
  const shown = mounted ? threads : [];
  const matches = useCallback((thread: Thread) => thread.title.toLocaleLowerCase().includes(needle), [needle]);
  const open = useMemo(() => shown.filter((thread) => !thread.archived && matches(thread)), [shown, matches]);
  const archived = useMemo(() => shown.filter((thread) => thread.archived && matches(thread)), [shown, matches]);
  const groups = useMemo(() => groupByRecency(open), [open]);

  const openSession = useCallback((id: string) => {
    useThreadStore.getState().selectThread(id);
    useShellStore.getState().applySection("chats");
    navigate(`/s/${id}`);
    useShellStore.getState().setDrawerOpen(false);
  }, []);

  // Arrow keys on a row open and focus the neighbouring session.
  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const target = e.target as HTMLElement;
      if (!target.matches("[data-thread-row]")) return;
      const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-thread-row]") ?? [])];
      const next = rows[rows.indexOf(target) + (e.key === "ArrowDown" ? 1 : -1)];
      if (!next) return;
      e.preventDefault();
      next.focus();
      openSession(next.dataset.threadRow!);
    },
    [openSession],
  );

  const row = (thread: Thread) => {
    const extra = flags.get(thread.id);
    const active = thread.id === activeId && section === "chats";
    return (
      <SessionRow
        key={thread.id}
        thread={thread}
        active={active}
        unread={Boolean(extra?.unread)}
        pending={Boolean(extra?.pending)}
        onSelect={() => openSession(thread.id)}
      />
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-line-soft pt-2">
      {shown.length > 0 && (
        <div className="flex-none px-0.5 pb-1">
          <Input
            type="search"
            aria-label={t("chat.threads.searchAria")}
            placeholder={t("chat.threads.searchPlaceholder")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            compact
          />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {open.length === 0 && archived.length === 0 ? (
          needle ? (
            <p role="status" className="px-2 py-3 text-body text-ink-mute">{t("chat.threads.noMatch")}</p>
          ) : (
            <p className="px-2 py-3 text-body text-ink-mute">{t("shell.sessions.hint")}</p>
          )
        ) : (
          <nav ref={listRef} aria-label={t("chat.threads.navAria")} onKeyDown={onKeyDown} className="flex flex-col">
            {groups.map(({ label, items }) => (
              <section key={label} aria-label={t(label)} className="pt-2">
                <h2 className="px-2 pb-1 text-meta font-medium text-ink-mute">{t(label)}</h2>
                <ul className="flex flex-col gap-px">{items.map(row)}</ul>
              </section>
            ))}
            {archived.length > 0 && (
              <details key={needle ? "search" : "all"} open={needle ? true : undefined} className="mt-2">
                <summary className="oh-focus-inner min-h-control-md cursor-pointer list-none rounded-control px-2 py-1.5 text-meta font-medium text-ink-mute marker:content-none hover:text-ink">
                  {t("chat.threads.archived", { n: archived.length })}
                </summary>
                <ul className="flex flex-col gap-px pt-1">{archived.map(row)}</ul>
              </details>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}

function DestButton({
  label,
  icon: Icon,
  chord,
  active,
  rail,
  mac,
  onClick,
}: {
  id: RailSection;
  label: MessageKey;
  icon: LucideIcon;
  chord?: string;
  active: boolean;
  rail: boolean;
  mac: boolean;
  onClick: () => void;
}) {
  const t = useT();
  const name = t(label);
  const hint = chord ? chordCaps(chord, mac).join("+") : undefined;
  return (
    <Button
      variant="ghost"
      size="md"
      iconOnly={rail}
      icon={<Icon size={16} aria-hidden />}
      aria-label={name}
      aria-current={active ? "page" : undefined}
      title={hint ? `${name} · ${hint}` : name}
      onClick={onClick}
      className={cn(rail ? undefined : "w-full justify-start", active && "bg-sub-200 text-ink")}
    >
      {rail ? null : <span className="truncate">{name}</span>}
    </Button>
  );
}
