"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ChatProviderPicker } from "@/components/agent/ChatProviderPicker";
import { chatProviderStatus } from "@/components/agent/chatProvider";
import { useProviderStore } from "@/components/providers/providerStore";
import { useShellStore } from "@/components/shell/shellStore";
import { useAssistProvider } from "@/lib/studioNilo/useAssistProvider";
import { useChatSetupRequestStore } from "@/store/chatSetupStore";
import { useT } from "@/i18n/store";

/**
 * Which provider Nilo and Assist will use, as one quiet line. Clicking it
 * opens the same picker the chat composer has, so a provider is chosen and
 * fixed in one place everywhere. With none ready, the line is a notice at the top
 * of the panel: connect one (the person chooses which, on the Providers screen)
 * or confirm the honest offline draft with a switch. Connect is the panel's one
 * primary until then; the composer's "send" waits, plainly disabled, for one of the two.
 */
export function ProviderLine({ offline, onToggleOffline, disabled }: { offline: boolean; onToggleOffline: () => void; disabled: boolean }) {
  const { provider } = useAssistProvider();
  const connection = useProviderStore((s) => s.connections.find((c) => c.id === provider?.id));
  const setSection = useShellStore((s) => s.setSection);
  const setupToken = useChatSetupRequestStore((s) => s.token);
  const [expanded, setExpanded] = useState(false);
  const t = useT();

  // A setup request raised anywhere (the composer's missing-provider action) opens the picker here.
  useEffect(() => {
    if (setupToken > 0) setExpanded(true);
  }, [setupToken]);

  if (!provider) {
    return (
      <div role="status" className="space-y-1.5 border-b border-line-soft px-3 py-2">
        <p className="t-body text-ink-dim">
          <span className="font-medium text-ink">{t("nilo.noProvider")}</span>
          {offline && <span className="text-ink-mute"> · {t("nilo.offlineNote")}</span>}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={offline ? "secondary" : "primary"} size="sm" onClick={() => setSection("providers")}>
            {t("nilo.connectAction")}
          </Button>
        <Button variant={offline ? "secondary" : "ghost"} size="sm" aria-pressed={offline} disabled={disabled} onClick={onToggleOffline}>
          {t("nilo.useOffline")}
        </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="border-b border-line-soft px-3 py-1.5">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          if (expanded) {
            setExpanded(false);
            return;
          }
          // Mounting the picker with a request pending opens its menu straight away.
          useChatSetupRequestStore.getState().requestSetup(null);
          setExpanded(true);
        }}
        className="t-meta text-ink-mute hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-signal"
      >
        {t("nilo.answersWith", { label: provider.label, status: connection ? chatProviderStatus(connection) : t("status.unavailable") })}
      </button>
      {expanded && (
        <div className="mt-1.5">
          <ChatProviderPicker onConnect={() => setSection("providers")} />
        </div>
      )}
    </div>
  );
}
