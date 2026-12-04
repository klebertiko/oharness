"use client";
import { Sparkles } from "lucide-react";
import { Button, EmptyState } from "@/components/ui";
import { useT } from "@/i18n/store";

/**
 * What an empty Studio canvas offers: ask Nilo, add a block yourself, or open a file. The card holds the
 * editor's one primary until the Nilo panel is open; from then on the panel's composer is the primary, so
 * this button steps down to a plain one and only sends the person to the field.
 */
export function EmptyCanvasCard({
  niloPanelOpen,
  onAskNilo,
  onAddBlock,
  onOpenFile,
}: {
  niloPanelOpen: boolean;
  onAskNilo: () => void;
  onAddBlock: () => void;
  onOpenFile: () => void;
}) {
  const t = useT();
  return (
    <EmptyState
      className="pointer-events-auto max-w-[440px] bg-sub-100"
      icon={<Sparkles size={18} strokeWidth={1.6} aria-hidden />}
      title={t("studio.empty.title")}
      action={
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button
            variant={niloPanelOpen ? "secondary" : "primary"}
            icon={<Sparkles size={14} aria-hidden />}
            onClick={niloPanelOpen ? () => document.getElementById("nilo-composer")?.focus() : onAskNilo}
          >
            {t("studio.empty.askNilo")}
          </Button>
          <Button onClick={onAddBlock}>{t("studio.empty.addBlock")}</Button>
          <Button variant="ghost" onClick={onOpenFile}>{t("studio.empty.open")}</Button>
        </div>
      }
    >
      {t("studio.empty.body")}
    </EmptyState>
  );
}