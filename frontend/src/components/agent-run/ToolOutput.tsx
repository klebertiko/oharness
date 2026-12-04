"use client";
import { useState } from "react";
import { useI18n } from "@/i18n/store";
import type { ToolCall } from "./types";

/**
 * Shared tool result chrome: exit code, truncation, timeout, redactions, and
 * the expandable mono body. Used by the broker `ToolCard` and the generic
 * `ToolRow` so every call in the transcript shows the same fields.
 */
export function ToolOutput({ call }: { call: ToolCall }) {
  const { t, plural } = useI18n();
  const [open, setOpen] = useState(false);
  const hasExit = typeof call.exitCode === "number";
  const hasRedactions = Boolean(call.redactions && call.redactions > 0);
  const hasMeta = hasExit || Boolean(call.truncated) || Boolean(call.timedOut) || hasRedactions;
  const hasResult = Boolean(call.result);
  if (!hasMeta && !hasResult) return null;

  const long = (call.result?.length ?? 0) > 240;

  return (
    <div className="mt-2" data-tool-output={call.callId}>
      {(hasMeta || long) && (
        <div className="flex flex-wrap items-center gap-2 text-meta text-ink-mute">
          {hasExit && <span>{t("tool.exit", { code: call.exitCode as number })}</span>}
          {call.truncated && (
            <span style={{ color: "var(--warn-text)" }}>{t("tool.truncated")}</span>
          )}
          {call.timedOut && (
            <span style={{ color: "var(--fault-text)" }}>{t("tool.timedOut")}</span>
          )}
          {hasRedactions && (
            <span>{plural("tool.redactions", call.redactions as number)}</span>
          )}
          {long && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="text-ink-mute hover:text-ink"
            >
              {open ? t("tool.collapse") : t("tool.expand")}
            </button>
          )}
        </div>
      )}
      {hasResult && (
        <pre
          className={
            "mt-1 overflow-x-auto rounded-control bg-sub-100 px-3 py-2 font-mono text-body leading-5 text-ink " +
            (open || !long ? "" : "max-h-40 overflow-y-hidden")
          }
        >
          {call.result}
        </pre>
      )}
    </div>
  );
}
