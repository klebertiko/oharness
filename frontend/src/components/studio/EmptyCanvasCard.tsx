"use client";
import { Sparkles } from "lucide-react";
import { Button, EmptyState } from "@/components/ui";
import { useT } from "@/i18n/store";

/**
 * What an empty Studio canvas offers: ask Nilo, add a block yourself, or open a file. The card holds the
 * editor's one primary until the Nilo panel is open; from then on the panel is where Nilo is asked, so the card
 * drops its own button and only says so, leaving the panel's primary alone.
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
          {!niloPanelOpen && (
            <Button variant="primary" icon={<Sparkles size={14} aria-hidden />} onClick={onAskNilo}>
              {t("studio.empty.askNilo")}
            </Button>
          )}
          <Button onClick={onAddBlock}>{t("studio.empty.addBlock")}</Button>
          <Button variant="ghost" onClick={onOpenFile}>{t("studio.empty.open")}</Button>
        </div>
      }
    >
      {niloPanelOpen ? t("studio.empty.bodyPanel") : t("studio.empty.body")}
    </EmptyState>
  );
}