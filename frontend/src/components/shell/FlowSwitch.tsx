"use client";

import { useEffect } from "react";
import { useI18n, useT } from "@/i18n/store";
import { useActiveRunStore } from "@/store/activeRunStore";
import { useFlowStore } from "@/store/flowStore";

/**
 * Global Flow switch for the title bar (ADR 0066 / #362).
 * Disabled only when the local engine is unreachable; otherwise reads/writes the shared store.
 */
export function FlowSwitch({ available }: { available: boolean }) {
  const t = useT();
  const { plural } = useI18n();
  const enabled = useFlowStore((s) => s.enabled);
  const hydrated = useFlowStore((s) => s.hydrated);
  const error = useFlowStore((s) => s.error);
  const announce = useFlowStore((s) => s.announce);
  const toggle = useFlowStore((s) => s.toggle);
  const clearAnnounce = useFlowStore((s) => s.clearAnnounce);
  const runId = useActiveRunStore((s) => s.runId);
  // One known active run at most; never invent a count.
  const activeRuns = runId ? 1 : 0;

  useEffect(() => {
    if (!announce) return;
    const id = window.setTimeout(() => clearAnnounce(), 1200);
    return () => window.clearTimeout(id);
  }, [announce, clearAnnounce]);

  const unavailable = !available;
  const busy = available && !hydrated;
  const checked = available && hydrated && enabled;
  const shared =
    activeRuns === 0 ? t("flow.shared.you") : plural("flow.shared", activeRuns);
  const label = checked
    ? `${t("flow.switch.label")} · ${shared}`
    : `${t("flow.switch.label")} · ${t("flow.state.off")}`;

  const title = unavailable
    ? t("flow.unavailable")
    : error
      ? error
      : t("flow.switch.detail");

  return (
    <span className="flex items-center gap-1.5">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={t("flow.switch.label")}
        disabled={unavailable || busy}
        title={title}
        onClick={() => void toggle()}
        className="oh-focus-inner t-body flex h-control-md items-center gap-1.5 rounded-control px-2 text-ink-mute transition-colors hover:bg-sub-200 hover:text-ink disabled:cursor-not-allowed disabled:text-ink-mute"
        data-flow-switch={checked ? "on" : "off"}
      >
        <span
          aria-hidden
          className={
            checked
              ? "inline-block h-2 w-2 rotate-45 border border-signal bg-signal"
              : "inline-block h-2 w-2 rounded-none border border-ink-mute bg-transparent"
          }
        />
        <span className="max-w-[220px] truncate">{label}</span>
      </button>
      <span className="sr-only" aria-live="polite">
        {announce === "on" ? t("flow.announce.on") : announce === "off" ? t("flow.announce.off") : ""}
      </span>
      {error && available && (
        <span role="alert" className="t-meta max-w-[180px] truncate text-fault-text">
          {error}
        </span>
      )}
    </span>
  );
}

/** Compact Flow cell for the status bar. */
export function FlowStatusCell({ available }: { available: boolean }) {
  const t = useT();
  const { plural } = useI18n();
  const enabled = useFlowStore((s) => s.enabled);
  const runId = useActiveRunStore((s) => s.runId);
  const activeRuns = runId ? 1 : 0;
  if (!available) {
    return (
      <span role="status" data-flow-status="cell">
        {t("flow.unavailable")}
      </span>
    );
  }
  if (!enabled) {
    return (
      <span role="status" data-flow-status="cell">
        {`${t("flow.switch.label")} · ${t("flow.state.off")}`}
      </span>
    );
  }
  const shared = activeRuns === 0 ? t("flow.shared.you") : plural("flow.shared", activeRuns);
  return (
    <span role="status" data-flow-status="cell">
      {`${t("flow.switch.label")} · ${shared}`}
    </span>
  );
}
