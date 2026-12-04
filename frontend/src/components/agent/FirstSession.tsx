"use client";

import { useEffect } from "react";
import { Code2, ListChecks, Search } from "lucide-react";
import { Nilo } from "@/components/brand/Nilo";
import { Button } from "@/components/ui";
import { useT } from "@/i18n/store";
import { missingProviderAction, performInPlace } from "@/components/providers/composerAction";
import { closestToReady, nextStep, stepText, type NextStep } from "@/components/providers/nextStep";
import { isChatCapable } from "@/components/agent/chatProvider";
import { useProviderStore, type Connection } from "@/components/providers/providerStore";
import { useShellStore } from "@/components/shell/shellStore";
import { useChatSetupRequestStore } from "@/store/chatSetupStore";

const IDEAS = [
  { icon: Code2, title: "onboard.idea.build", prompt: "onboard.idea.buildPrompt" },
  { icon: ListChecks, title: "onboard.idea.task", prompt: "onboard.idea.taskPrompt" },
  { icon: Search, title: "onboard.idea.explore", prompt: "onboard.idea.explorePrompt" },
] as const;

export function FirstSession({
  readyLabel,
  harnessName,
  direct,
  onSuggest,
}: {
  readyLabel?: string | null;
  harnessName?: string | null;
  direct: boolean;
  onSuggest: (prompt: string) => void;
}) {
  const t = useT();
  const loadState = useProviderStore((s) => s.loadState);
  const connections = useProviderStore((s) => s.connections);
  const detectClis = useProviderStore((s) => s.detectClis);
  const loginWatch = useProviderStore((s) => s.loginWatch);
  const goProviders = () => useShellStore.getState().setSection("providers");
  const requestSetup = useChatSetupRequestStore((s) => s.requestSetup);

  useEffect(() => {
    if (loadState === "ready") void detectClis();
  }, [loadState, detectClis]);

  if (readyLabel) {
    return (
      <div className="oh-agent-welcome mx-auto flex w-full max-w-[680px] flex-col pt-[clamp(2rem,10vh,7rem)]">
        <div className="mb-6 flex items-end justify-between gap-8">
          <div className="min-w-0 max-w-[560px]">
            <h1 className="t-display text-display text-ink">{t("onboard.title")}</h1>
            <p className="mt-2 text-reading text-ink-mute">{t("onboard.lead")}</p>
          </div>
          <Nilo className="hidden flex-none sm:block" />
        </div>
        <ul className="divide-y divide-line-soft border-y border-line-soft" aria-label={t("onboard.ideas")}>
          {IDEAS.map(({ icon: Icon, title, prompt }) => (
            <li key={title}>
              <button
                type="button"
                className="oh-focus-inner group flex min-h-control-lg w-full items-center gap-3 px-1 py-2.5 text-left transition-colors hover:bg-sub-100"
                onClick={() => onSuggest(t(prompt))}
              >
                <span className="grid h-8 w-8 place-items-center text-ink-mute transition-colors group-hover:text-signal-text">
                  <Icon size={16} strokeWidth={1.7} aria-hidden />
                </span>
                <span className="text-title text-ink-dim group-hover:text-ink">{t(title)}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-4 flex min-h-control-md items-center text-body text-ink-mute">
          {direct ? t("onboard.direct") : (harnessName || t("onboard.harnessFallback"))}
          {" \u00b7 "}
          <span className="ml-1 text-ink-dim">{readyLabel}</span>
        </p>
      </div>
    );
  }

  const pending = connections.filter(isChatCapable);
  const focus = closestToReady(pending);
  const others = pending.filter((c) => c.id !== focus?.id && nextStep(c));

  return (
    <div className="oh-agent-welcome mx-auto flex w-full max-w-[680px] flex-col pt-[clamp(2rem,10vh,7rem)]">
      <div className="mb-6 flex items-end justify-between gap-8">
        <div className="min-w-0 max-w-[560px]">
          <h1 className="t-display text-display text-ink">{t("onboard.setupTitle")}</h1>
          <p className="mt-2 text-reading text-ink-mute">{focus ? t("onboard.setupLead") : t("onboard.setupEmpty")}</p>
          <div className="mt-4">
            <Button variant={focus ? "secondary" : "primary"} onClick={() => { requestSetup(focus?.id ?? missingProviderAction(connections)?.id ?? null); goProviders(); }}>
              {t("onboard.openProviders")}
            </Button>
          </div>
        </div>
        <Nilo className="hidden flex-none sm:block" />
      </div>
      {focus && (
        <SetupCard
          connection={focus}
          step={nextStep(focus)!}
          primary
          signingIn={loginWatch?.connectionId === focus.id}
          onOpenProviders={goProviders}
          onRequestSetup={requestSetup}
        />
      )}
      {others.length > 0 && (
        <ul className="mt-3 divide-y divide-line-soft border-y border-line-soft" aria-label={t("onboard.otherConnections")}>
          {others.map((c) => {
            const step = nextStep(c);
            if (!step) return null;
            return (
              <li key={c.id} className="flex min-h-control-lg items-center justify-between gap-3 py-1.5">
                <div className="min-w-0">
                  <p className="truncate text-body text-ink">{c.label}</p>
                  <p className="truncate text-meta text-ink-mute">{loginWatch?.connectionId === c.id ? t("onboard.signingIn") : stepText(c, step)}</p>
                </div>
                <SetupAction connection={c} step={step} signingIn={loginWatch?.connectionId === c.id} primary={false} onOpenProviders={goProviders} onRequestSetup={requestSetup} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function runStep(connection: Connection, step: NextStep, onOpenProviders: () => void, onRequestSetup: (id: string | null) => void) {
  if (step.kind === "turnOn") {
    void useProviderStore.getState().toggleEnabled(connection.id);
    return;
  }
  if (step.kind === "login") {
    void useProviderStore.getState().startLogin(connection.id);
    return;
  }
  if (step.kind === "copy" || step.kind === "link") {
    performInPlace(step);
    return;
  }
  onRequestSetup(connection.id);
  onOpenProviders();
}

function SetupAction({
  connection,
  step,
  signingIn,
  primary,
  onOpenProviders,
  onRequestSetup,
}: {
  connection: Connection;
  step: NextStep;
  signingIn: boolean;
  primary: boolean;
  onOpenProviders: () => void;
  onRequestSetup: (id: string | null) => void;
}) {
  const t = useT();
  return (
    <Button variant={primary ? "primary" : "secondary"} size="sm" disabled={signingIn} onClick={() => runStep(connection, step, onOpenProviders, onRequestSetup)}>
      {signingIn ? t("onboard.signingIn") : step.label}
    </Button>
  );
}

function SetupCard({
  connection,
  step,
  primary,
  signingIn,
  onOpenProviders,
  onRequestSetup,
}: {
  connection: Connection;
  step: NextStep;
  primary: boolean;
  signingIn: boolean;
  onOpenProviders: () => void;
  onRequestSetup: (id: string | null) => void;
}) {
  const t = useT();
  return (
    <div className="rounded-panel border border-line-soft bg-sub-100 px-4 py-3">
      <p className="t-heading text-ink">{connection.label}</p>
      <p className="mt-1 text-body text-ink-mute">{signingIn ? t("onboard.signingIn") : stepText(connection, step)}</p>
      <div className="mt-3">
        <SetupAction connection={connection} step={step} signingIn={signingIn} primary={primary} onOpenProviders={onOpenProviders} onRequestSetup={onRequestSetup} />
      </div>
    </div>
  );
}
