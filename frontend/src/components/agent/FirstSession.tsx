"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Code2, ListChecks, Search } from "lucide-react";
import { Nilo } from "@/components/brand/Nilo";
import { Button } from "@/components/ui";
import { useT } from "@/i18n/store";
import { missingProviderAction, performInPlace } from "@/components/providers/composerAction";
import { closestToReady, nextStep, type NextStep } from "@/components/providers/nextStep";
import { isChatCapable, providerFault, providerReadiness } from "@/components/agent/chatProvider";
import { specOf, useProviderStore, type Connection } from "@/components/providers/providerStore";
import { useShellStore } from "@/components/shell/shellStore";
import { useChatSetupRequestStore } from "@/store/chatSetupStore";
import { useChatProviderStore } from "@/store/chatProviderStore";
import type { MessageKey } from "@/i18n/translate";
import type { ProviderId } from "@/components/providers/catalog";

const IDEAS = [
  { icon: Code2, title: "onboard.idea.build", prompt: "onboard.idea.buildPrompt" },
  { icon: ListChecks, title: "onboard.idea.task", prompt: "onboard.idea.taskPrompt" },
  { icon: Search, title: "onboard.idea.explore", prompt: "onboard.idea.explorePrompt" },
] as const;

type Path = "subscription" | "api-key";

/* Secondary actions: a visible border and ink on the page background in both themes,
   not the grey-on-grey fill of the stock secondary button. */
const SECONDARY = "border-ink-mute bg-transparent text-ink hover:bg-sub-200 active:bg-sub-300";
/* A path, not a second call to action: muted text, no fill, no chrome. */
const OPEN_LIST = "h-auto min-h-0 px-0 py-0 text-body font-normal text-signal-text hover:bg-transparent hover:text-signal-text hover:underline";

type Offer = {
  provider: ProviderId;
  residence?: "local" | "cloud";
  name: MessageKey;
  hint: MessageKey;
};

const SUBSCRIPTION_OFFERS: Offer[] = [
  { provider: "anthropic", name: "onboard.offer.claude", hint: "onboard.offer.claudeHint" },
  { provider: "openai", name: "onboard.offer.codex", hint: "onboard.offer.codexHint" },
  { provider: "cursor", name: "onboard.offer.cursor", hint: "onboard.offer.cursorHint" },
];

const API_KEY_OFFERS: Offer[] = [
  { provider: "openrouter", name: "onboard.offer.openrouter", hint: "onboard.offer.openrouterHint" },
  { provider: "ollama", residence: "cloud", name: "onboard.offer.ollamaCloud", hint: "onboard.offer.ollamaCloudHint" },
];

function isLocalOllama(c: Connection): boolean {
  return c.provider === "ollama" && c.residence === "local";
}

function isCustomEndpoint(c: Connection): boolean {
  return c.provider === "openai-compatible" || c.provider === "anthropic-gateway";
}

function matchesOffer(c: Connection, offer: Offer): boolean {
  return c.provider === offer.provider && (offer.residence ? c.residence === offer.residence : true);
}

function matchesPath(c: Connection, path: Path): boolean {
  if (isLocalOllama(c) || isCustomEndpoint(c)) return false;
  const kind = specOf(c).credential.kind;
  return path === "subscription" ? kind === "cli" : kind === "api-key";
}

export function connectionStateWord(c: Connection, step: NextStep | null, t: (key: MessageKey) => string): string {
  if (step?.kind === "login") return t("onboard.state.needLogin");
  if (step?.kind === "paste" || step?.kind === "replaceKey") return t("onboard.state.needKey");
  if (step?.kind === "link" && providerFault(c) === "cli-missing") return t("onboard.state.needInstall");
  if (step?.kind === "model" || step?.kind === "copy" && !providerFault(c)) return t("onboard.state.needModel");
  if (step?.kind === "turnOn") return t("onboard.state.off");
  if (!step && providerReadiness(c).ready) return t("onboard.state.ready");
  if (step?.status) return step.status;
  return providerReadiness(c).label;
}

function LoadingMark() {
  return (
    <span
      className="inline-block size-5 shrink-0 rounded-full border-2 border-current border-r-transparent animate-spin motion-reduce:animate-none motion-reduce:border-r-current"
      aria-hidden
    />
  );
}

function StageFrame({ title, lead, pending, children }: { title: string; lead?: string; pending?: boolean; children?: ReactNode }) {
  return (
    <div className="oh-agent-welcome mx-auto flex w-full max-w-[680px] flex-col pt-[clamp(2rem,10vh,7rem)]" aria-busy={pending || undefined}>
      <div className="mb-6 flex items-end justify-between gap-8">
        <div className="min-w-0 max-w-[560px]">
          <h1 className="t-display inline-flex items-center gap-3 text-display text-ink">
            {pending ? <LoadingMark /> : null}
            {title}
          </h1>
          {lead ? <p className="mt-2 text-reading text-ink-dim">{lead}</p> : null}
        </div>
        <Nilo className="hidden flex-none sm:block" />
      </div>
      {children}
    </div>
  );
}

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
  const listedIds = useProviderStore((s) => s.listedIds);
  const detectClis = useProviderStore((s) => s.detectClis);
  const loginWatch = useProviderStore((s) => s.loginWatch);
  const hydrate = useProviderStore((s) => s.hydrate);
  const goProviders = () => useShellStore.getState().setSection("providers");
  const requestSetup = useChatSetupRequestStore((s) => s.requestSetup);
  const chosenId = useChatProviderStore((s) => s.chosenId);
  const [path, setPath] = useState<Path | null>(null);
  // Choosing a way in (or going back) replaces the button that had focus; the focus moves on with the flow.
  const chooseRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"back" | "choose" | null>(null);
  const goPath = (next: Path | null) => {
    focusNext.current = next ? "back" : "choose";
    setPath(next);
  };

  useEffect(() => {
    if (loadState === "ready") void detectClis();
  }, [loadState, detectClis]);

  useEffect(() => {
    const target = focusNext.current;
    focusNext.current = null;
    if (target === "back") backRef.current?.focus();
    else if (target === "choose") chooseRef.current?.focus();
  }, [path]);

  if (loadState === "loading" || loadState === "idle") {
    return <StageFrame title={t("onboard.loading")} pending />;
  }

  if (loadState === "offline") {
    return (
      <StageFrame title={t("onboard.offlineTitle")} lead={t("onboard.offlineLead")}>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={() => void hydrate()}>{t("onboard.retry")}</Button>
          <Button variant="ghost" className={OPEN_LIST} onClick={goProviders}>{t("onboard.openProviders")}</Button>
        </div>
      </StageFrame>
    );
  }

  if (readyLabel) {
    const status = !direct && harnessName ? `${t("onboard.readyLine", { name: readyLabel })} \u00b7 ${harnessName}` : t("onboard.readyLine", { name: readyLabel });
    return (
      <div className="oh-agent-welcome mx-auto flex w-full max-w-[680px] flex-col pt-[clamp(2rem,10vh,7rem)]">
        <div className="mb-6 flex items-end justify-between gap-8">
          <div className="min-w-0 max-w-[560px]">
            <h1 className="t-display text-display text-ink">{t("onboard.title")}</h1>
            <p className="mt-2 text-reading text-ink-dim">{t("onboard.lead")}</p>
            <p role="status" className="mt-3 inline-flex items-center gap-2 rounded-control border border-line-strong px-3 py-1 text-body text-ink">
              <span aria-hidden className="size-2 rounded-full bg-signal" />
              {status}
            </p>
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
      </div>
    );
  }

  const known = connections.filter((c) => !isCustomEndpoint(c) && (listedIds == null || listedIds.includes(c.id)));
  const localOllama = known.find(isLocalOllama) ?? null;
  const pending = known.filter((c) => (isChatCapable(c) || c.provider === "cursor") && nextStep(c));
  const openList = (id?: string | null) => {
    requestSetup(id ?? missingProviderAction(connections)?.id ?? null);
    goProviders();
  };

  // What turning off or removing the chosen connection did to the chat: it can no longer answer.
  const chosen = chosenId ? connections.find((c) => c.id === chosenId) : null;
  const effect = !chosenId ? null : !chosen ? t("onboard.effectGone") : !chosen.enabled ? t("onboard.effectOff", { name: chosen.label }) : null;

  const nearReady = Boolean(localOllama && nextStep(localOllama));
  const lead = path
    ? t("onboard.setupLead")
    : nearReady
      ? t("onboard.setupLeadLocal")
      : known.length === 0
        ? t("onboard.setupEmpty")
        : t("onboard.hasConnections");

  return (
    <StageFrame title={t("onboard.setupTitle")} lead={lead}>
      {effect && (
        <p role="status" className="mb-4 text-body text-ink-dim">
          {effect}
        </p>
      )}
      {!path && nearReady && localOllama && (
        <div className="mb-6">
          <SetupCard
            title={t("onboard.localOllamaTitle")}
            connection={localOllama}
            step={nextStep(localOllama)}
            highlight
            signingIn={loginWatch?.connectionId === localOllama.id}
            onOpenProviders={goProviders}
            onRequestSetup={requestSetup}
          />
        </div>
      )}
      {!path && (
        <div className="mb-4">
          <p className={nearReady ? "text-body text-ink-mute" : "text-reading text-ink"}>
            {t(nearReady ? "onboard.askPathOther" : "onboard.askPath")}
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Button
              ref={chooseRef}
              variant={nearReady ? "secondary" : "primary"}
              size={nearReady ? "md" : "lg"}
              className={nearReady ? `${SECONDARY} justify-center` : "justify-center"}
              onClick={() => goPath("subscription")}
            >
              {t("onboard.pathSubscription")}
            </Button>
            <Button
              size={nearReady ? "md" : "lg"}
              className={`${SECONDARY} justify-center`}
              onClick={() => goPath("api-key")}
            >
              {t("onboard.pathApiKey")}
            </Button>
          </div>
        </div>
      )}
      {path && (
        <div className="mb-4">
          <Button ref={backRef} variant="ghost" onClick={() => goPath(null)}>{t("onboard.pathBack")}</Button>
        </div>
      )}
      {path && (
        <PathList
          path={path}
          connections={pending.filter((c) => matchesPath(c, path))}
          localOllama={localOllama}
          loginWatchId={loginWatch?.connectionId ?? null}
          onOpenProviders={goProviders}
          onRequestSetup={requestSetup}
          onOpenList={openList}
        />
      )}
      <div className="mt-4">
        <Button variant="ghost" className={OPEN_LIST} onClick={() => openList(null)}>{t("onboard.openProviders")}</Button>
      </div>
    </StageFrame>
  );
}

function PathList({
  path,
  connections,
  localOllama,
  loginWatchId,
  onOpenProviders,
  onRequestSetup,
  onOpenList,
}: {
  path: Path;
  connections: Connection[];
  localOllama: Connection | null;
  loginWatchId: string | null;
  onOpenProviders: () => void;
  onRequestSetup: (id: string | null) => void;
  onOpenList: (id?: string | null) => void;
}) {
  const t = useT();
  const offers = path === "subscription" ? SUBSCRIPTION_OFFERS : API_KEY_OFFERS;
  const unmatched = offers.filter((offer) => !connections.some((c) => matchesOffer(c, offer)));
  const focus = closestToReady(connections.filter((c) => nextStep(c))) ?? connections[0] ?? null;
  const ollamaCard = path === "api-key" && localOllama && !focus;
  const hasPrimary = Boolean(focus) || Boolean(ollamaCard);
  const others = connections.filter((c) => c.id !== focus?.id);
  return (
    <div className="flex flex-col gap-3">
      {focus && (
        <SetupCard
          connection={focus}
          step={nextStep(focus)}
          primary
          signingIn={loginWatchId === focus.id}
          onOpenProviders={onOpenProviders}
          onRequestSetup={onRequestSetup}
        />
      )}
      {path === "api-key" && localOllama && !focus && (
        <SetupCard
          title={t("onboard.localOllamaTitle")}
          connection={localOllama}
          step={nextStep(localOllama)}
          highlight
          signingIn={loginWatchId === localOllama.id}
          onOpenProviders={onOpenProviders}
          onRequestSetup={onRequestSetup}
        />
      )}
      {others.length > 0 && (
        <ul className="divide-y divide-line-soft border-y border-line-soft" aria-label={t("onboard.otherConnections")}>
          {others.map((c) => {
            const step = nextStep(c);
            return (
              <li key={c.id} className="flex min-h-control-lg items-center justify-between gap-3 py-1.5">
                <div className="min-w-0">
                  <p className="truncate text-body text-ink">{c.label}</p>
                  <p className="truncate text-meta text-ink-mute">
                    {loginWatchId === c.id ? t("onboard.signingIn") : connectionStateWord(c, step, t)}
                  </p>
                </div>
                {step && (
                  <SetupAction
                    connection={c}
                    step={step}
                    signingIn={loginWatchId === c.id}
                    primary={false}
                    onOpenProviders={onOpenProviders}
                    onRequestSetup={onRequestSetup}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {unmatched.map((offer, index) => (
        <div key={`${offer.provider}:${offer.residence ?? "any"}`} className="rounded-panel border border-line-soft px-4 py-3">
          <p className="t-heading text-ink">{t(offer.name)}</p>
          <p className="mt-1 text-body text-ink-mute">{t(offer.hint)}</p>
          <div className="mt-3">
            <Button
              variant={!hasPrimary && index === 0 ? "primary" : "secondary"}
              className={!hasPrimary && index === 0 ? undefined : SECONDARY}
              onClick={() => onOpenList(null)}
            >
              {t("onboard.configure")}
            </Button>
          </div>
        </div>
      ))}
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
    <Button
      variant={primary ? "primary" : "secondary"}
      size={primary ? "lg" : "md"}
      className={primary ? undefined : SECONDARY}
      disabled={signingIn}
      onClick={() => runStep(connection, step, onOpenProviders, onRequestSetup)}
    >
      {signingIn ? t("onboard.signingIn") : step.label}
    </Button>
  );
}

function SetupCard({
  connection,
  step,
  primary,
  highlight,
  title,
  signingIn,
  onOpenProviders,
  onRequestSetup,
}: {
  connection: Connection;
  step: NextStep | null;
  primary?: boolean;
  highlight?: boolean;
  title?: string;
  signingIn: boolean;
  onOpenProviders: () => void;
  onRequestSetup: (id: string | null) => void;
}) {
  const t = useT();
  const state = signingIn ? t("onboard.signingIn") : connectionStateWord(connection, step, t);
  const hint = highlight ? t("onboard.localOllamaLead") : step && step.hint !== step.label ? step.hint : null;
  return (
    <div className={`rounded-panel border px-4 py-3 ${highlight ? "border-signal bg-sub-100" : "border-line-soft bg-sub-100"}`}>
      <p className="t-heading text-ink">{title ?? connection.label}</p>
      <p className="mt-1 text-body text-ink">{state}</p>
      {hint && hint !== state && <p className="mt-1 text-body text-ink-mute">{hint}</p>}
      {step && (
        <div className="mt-3">
          <SetupAction
            connection={connection}
            step={step}
            signingIn={signingIn}
            primary={Boolean(primary || highlight)}
            onOpenProviders={onOpenProviders}
            onRequestSetup={onRequestSetup}
          />
        </div>
      )}
    </div>
  );
}
