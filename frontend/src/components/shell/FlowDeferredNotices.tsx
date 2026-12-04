"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui";
import { useI18n, useT } from "@/i18n/store";
import { useFlowDeferredStore } from "@/store/flowDeferredStore";
import { useFlowStore } from "@/store/flowStore";

/**
 * Chip + panel for notices deferred while Flow is on (S6).
 * Keyboard: Enter/Space on the chip opens; Esc closes. Critical tones never land here.
 */
export function FlowDeferredNotices() {
  const t = useT();
  const { plural } = useI18n();
  const flowOn = useFlowStore((s) => s.enabled);
  const items = useFlowDeferredStore((s) => s.items);
  const open = useFlowDeferredStore((s) => s.open);
  const setOpen = useFlowDeferredStore((s) => s.setOpen);
  const clear = useFlowDeferredStore((s) => s.clear);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  if (!flowOn || items.length === 0) return null;

  const label = plural("flow.deferred.chip", items.length);

  return (
    <div className="oh-flow-deferred pointer-events-auto fixed bottom-(--pad-4) left-(--pad-4) z-50 flex max-w-[min(24rem,calc(100vw-2rem))] flex-col gap-(--gap-2)">
      <Button
        variant="secondary"
        size="sm"
        className="oh-focus-inner t-meta justify-start gap-1.5 border-line bg-sub-100 px-2.5 text-ink-dim shadow-(--shadow-soft)"
        aria-expanded={open}
        aria-controls="oh-flow-deferred-panel"
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-none bg-signal" />
        {label}
      </Button>
      {open && (
        <div
          id="oh-flow-deferred-panel"
          role="region"
          aria-label={label}
          className="oh-sheet flex flex-col gap-(--gap-2) rounded-md border border-border-1 bg-bg-elevated p-(--pad-3) shadow-(--shadow-float)"
        >
          <p className="t-meta text-ink-mute">{t("flow.deferred.note")}</p>
          <ul className="flex max-h-[40vh] flex-col gap-(--gap-2) overflow-y-auto">
            {items.map((item) => (
              <li key={item.id} className="rounded-control border border-line-soft px-2 py-1.5">
                <p className="t-ui font-medium text-ink">{item.title}</p>
                {item.body && <p className="t-meta text-ink-mute">{item.body}</p>}
              </li>
            ))}
          </ul>
          <Button variant="ghost" size="sm" className="t-meta self-end text-ink-mute" onClick={() => clear()}>
            {t("flow.deferred.clear")}
          </Button>
        </div>
      )}
    </div>
  );
}
