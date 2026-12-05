"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUp, Square } from "lucide-react";

import { HarnessBar } from "@/components/agent/HarnessBar";
import { ChatComposer, presetFromSlashText } from "@/components/agent/ChatComposer";
import { AssistantMarkdown } from "./AssistantMarkdown";
import { MessageActions } from "./MessageActions";
import { useChatTools } from "@/components/agent/useChatTools";
import { usePermissionMode } from "@/components/agent/usePermissionMode";
import { useWorkspaceTrust } from "@/components/agent/useWorkspaceTrust";
import { policyRefusals } from "@/components/agent/policyRefusals";
import { PlanArtifactCard } from "@/components/agent/PlanArtifactCard";
import { usePlanArtifact } from "@/components/agent/usePlanArtifact";
import { QueuedMessages } from "@/components/agent/QueuedMessages";
import { MAX_QUEUED, MAX_QUEUED_CHARS, queueRefusal, useMessageQueueStore } from "@/store/messageQueueStore";
import { PERMISSION_LABEL, isPermissionMode, type PermissionMode } from "@/lib/permissionMode";
import type { ToolPreset } from "@/components/agent/chatCommands";
import { ChatProviderPicker } from "@/components/agent/ChatProviderPicker";
import { WorkspacePicker } from "@/components/agent/WorkspacePicker";
import { WorktreeToggle } from "@/components/agent/WorktreeToggle";
import { pickChatProvider } from "@/components/agent/chatProvider";
import { missingProviderAction, performInPlace } from "@/components/providers/composerAction";
import { ProviderErrorLines } from "@/components/providers/ProviderError";
import { ComposerUsageLimit } from "@/components/providers/UsageLimitBanner";
import { ChatFallbackNotice } from "@/components/providers/FallbackNotice";
import { useChatProviderStore } from "@/store/chatProviderStore";
import { useComposerDraftStore } from "@/store/composerDraftStore";
import { modelOverride, NEW_CHAT_KEY, useChatModelStore } from "@/store/chatModelStore";
import { useChatSetupRequestStore } from "@/store/chatSetupStore";
import { chosenWorkspace, useWorkspaceStore } from "@/store/workspaceStore";
import { FirstSession } from "@/components/agent/FirstSession";
import { ThinkingStatus } from "@/components/brand/ThinkingStatus";
import { liveActionParts } from "@/components/brand/liveAction";
import { Transcript } from "@/components/agent-run/Transcript";
import { HistoricalRunDetail } from "@/components/agent-run/HistoricalRunDetail";
import { RunDetailRegion, RunDetailToggle } from "@/components/agent-run/RunDetailToggle";
import { SubagentToggle } from "@/components/agent/SubagentToggle";
import { useSubagentStore } from "@/store/subagentStore";
import { ToolHooksButton } from "@/components/agent/ToolHooksSheet";
import { FlowToggle } from "@/components/agent-run/FlowToggle";
import { RunBudgetField } from "@/components/agent-run/RunBudgetField";
import { useT } from "@/i18n/store";
import { useRunStream } from "@/components/agent-run/useRunStream";
import { Gate } from "@/components/agent-run/Gate";
import { bundleGraphToEngine } from "@/lib/bundleGraph";
import { summarizeRunOutput } from "@/lib/summarizeRun";
import { useProviderStore } from "@/components/providers/providerStore";
import { useShellStore } from "@/components/shell/shellStore";
import { useCanvasStore } from "@/store/canvasStore";
import { useHarnessSessionStore } from "@/store/harnessSessionStore";
import { NO_HARNESS, type ThreadHarness } from "@/lib/chatHarness";
import { useChatHarness } from "./useChatHarness";
import { canForkForHarness, useThreadStore } from "@/store/threadStore";
import { contextTurns } from "./conversationTurns";
import { Button, KbdChord, Notice } from "@/components/ui";
import { chordCaps, useIsMac } from "@/components/shell/keys";

/* Hallmark · genre: modern-minimal editorial workspace
   macrostructure: Quiet Desk · design-system: design.md · designed-as-app */
/**
 * Chats home: messages for the active thread and the composer.
 * The harness picker sits in the composer toolbar. Run ladder is optional.
 */
/** The first message of a new chat creates its thread; the model picked before that follows it. */
function adoptNewChat(threadId: string): string {
  useChatModelStore.getState().adopt(NEW_CHAT_KEY, threadId);
  return threadId;
}

/** Fork a fresh harness change into a new chat; the model choice for this conversation follows, the permission mode deliberately does not (the new chat asks, like any new chat). */
function moveHarnessChangeToNewChat(threadId: string) {
  const forkId = useThreadStore.getState().forkThreadForHarness(threadId);
  if (!forkId) return;
  useChatModelStore.setState((s) => (s.overrides[threadId] ? { overrides: { ...s.overrides, [forkId]: { ...s.overrides[threadId] } } } : s));
}

export function AgentStage() {
  const enabled = useHarnessSessionStore((s) => s.enabled);
  const activeBundle = useHarnessSessionStore((s) => s.activeBundle);
  const hydrated = useHarnessSessionStore((s) => s.hydrated);
  const hydrate = useHarnessSessionStore((s) => s.hydrate);

  const chatHarness = useChatHarness(true);
  const activeThreadId = useThreadStore((s) => s.activeThreadId);
  const createThread = useThreadStore((s) => s.createThread);
  const appendMessage = useThreadStore((s) => s.appendMessage);
  const messagesByThread = useThreadStore((s) => s.messagesByThread);

  const setRunning = useCanvasStore((s) => s.setRunning);
  const connections = useProviderStore((s) => s.connections);
  const loadState = useProviderStore((s) => s.loadState);
  const chosenProviderId = useChatProviderStore((s) => s.chosenId);
  const goToProviders = useShellStore((s) => s.setSection);
  const workspace = useWorkspaceStore(chosenWorkspace);
  const provider = useMemo(
    () => pickChatProvider(connections, chosenProviderId),
    [connections, chosenProviderId],
  );
  // design.md § Provider stance: never a bare "Unavailable" — when nothing
  // resolves, the composer states exactly what's missing as an action, and
  // that action opens the combo's inline setup for the right connection.
  const missing = useMemo(
    () => missingProviderAction(connections, chosenProviderId),
    [connections, chosenProviderId],
  );
  const requestProviderSetup = useChatSetupRequestStore((s) => s.requestSetup);
  // Chat tools broker (contract v1.1): what `/` can offer for this workspace
  // with this connection. Absent workspace → the menu says why.
  const chatTools = useChatTools(
    workspace ? { rootPath: workspace.rootPath, name: workspace.name } : null,
    provider?.id,
  );

  // Permission mode of this conversation: selected here, enforced by the sidecar.
  const permission = usePermissionMode(activeThreadId);
  // Workspace trust (stored by the sidecar) only matters under Auto and Workspace write.
  const trust = useWorkspaceTrust(chatTools.workspace?.root ?? null, permission.mode === "auto_workspace" || permission.mode === "workspace_write");

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draftKey = activeThreadId ?? "new";
  const instruction = drafts[draftKey] ?? "";
  const setInstruction = (value: string) => setDrafts((current) => ({ ...current, [draftKey]: value }));
  // The model comes from the chat combo: this chat's own pick, else the connection default (empty).
  const modelPins = useChatModelStore((s) => s.overrides);
  const selectedModel = provider ? modelOverride(modelPins, activeThreadId ?? NEW_CHAT_KEY, provider.id) : "";
  const connection = connections.find((c) => c.id === provider?.id) ?? null;
  const runOwner = useRef<{ threadId: string; instruction: string; providerLabel?: string; harness: ThreadHarness } | null>(null);
  const [showRunDetail, setShowRunDetail] = useState(false);
  const savedRunFor = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const mac = useIsMac();
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const applySuggestion = (prompt: string) => {
    setInstruction(prompt);
    composerRef.current?.focus();
  };

  useEffect(() => {
    if (!hydrated) void hydrate().catch(() => undefined);
  }, [hydrated, hydrate]);

  useEffect(() => {
    setShowRunDetail(false);
    setFollowing(true);
  }, [activeThreadId]);

  const messages = useMemo(() => {
    if (!activeThreadId) return [];
    return messagesByThread[activeThreadId] ?? [];
  }, [activeThreadId, messagesByThread]);

  const graph = useMemo(
    () =>
      bundleGraphToEngine(
        activeBundle?.graph as { nodes?: unknown[]; edges?: unknown[] } | undefined,
        instruction.trim() || undefined,
        provider?.id
      ),
    [activeBundle, instruction, provider]
  );

  const t = useT();
  const { run, elapsed, live, reset, start, stop, resolveGate } = useRunStream({
    graph,
    harnessEnabled: enabled,
  });
  const ownerThreadId = runOwner.current?.threadId ?? activeThreadId;
  const runInCurrentChat = ownerThreadId === activeThreadId;
  const planArtifact = usePlanArtifact(activeThreadId, permission.mode === "plan", runInCurrentChat ? run.proposedPlan : undefined);
  const liveAnswer = run.plan.flatMap((segment) => segment.blocks
    .filter((block) => block.kind === "text")
    .map((block) => block.text)).join("\n\n");

  // One "run detail" control per run. A finished run saved on a chat message is
  // offered by that message (HistoricalRunDetail); the stage only offers it for
  // a run that has no message to carry it — one still in flight.
  const stageDetailId = useId();
  const runSettingsId = useId();
  const [runSettingsOpen, setRunSettingsOpen] = useState(false);
  const runSavedOnMessage = Boolean(run.runId) && messages.some((m) => m.runId === run.runId);
  const showStageDetailControl =
    (runInCurrentChat && live) ||
    (runInCurrentChat && (run.status === "complete" || run.status === "error" || run.status === "stopped") &&
      !runSavedOnMessage);

  const pendingToolApproval = run.plan.some((segment) =>
    segment.blocks.some((block) =>
      block.kind === "tool" && Boolean(block.call.approval) &&
      !block.call.approval?.decision && !block.call.denied
    )
  );

  useEffect(() => {
    if (pendingToolApproval) setShowRunDetail(true);
  }, [pendingToolApproval]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Navigation must not cancel a turn that still belongs to another chat.
  useEffect(() => {
    if (activeThreadId !== null || live) return;
    reset();
    runOwner.current = null;
    composerRef.current?.focus();
  }, [activeThreadId, reset]);

  useEffect(() => {
    setRunning(live);
  }, [live, setRunning]);

  // Persist assistant reply onto the thread when a run finishes.
  useEffect(() => {
    if (!ownerThreadId) return;
    if (live) return;
    if (!run.runId) return;
    if (run.status !== "complete" && run.status !== "error" && run.status !== "stopped") {
      return;
    }
    if (savedRunFor.current === run.runId) return;
    const text = summarizeRunOutput(run);
    if (!text) return;
    savedRunFor.current = run.runId;
    // Deleting a chat while it runs must not resurrect its message bucket.
    if (!useThreadStore.getState().threads.some((thread) => thread.id === ownerThreadId)) return;
    appendMessage(ownerThreadId, {
      role: "assistant",
      content: text,
      // A harness may pin/fail over to a connection other than the chat default.
      // Prefer runtime evidence; the selected connection labels direct turns only.
      providerLabel: (() => {
        const segment = [...run.plan].reverse().find((segment) => segment.output?.trim());
        const actual = connections.find((connection) => connection.id === segment?.connectionId);
        if (actual) return [actual.label, segment?.model].filter(Boolean).join(" · ");
        if (runOwner.current) return runOwner.current.providerLabel
          ? [runOwner.current.providerLabel, segment?.model].filter(Boolean).join(" · ") : segment?.model || undefined;
        return provider && !provider.chosen ? provider.label : undefined;
      })(),
      // Harness-graph runs persist a replayable event log server-side
      // (ExecutionLog); a direct/no-harness turn does not, so this id
      // 404s there — HistoricalRunDetail handles that by simply not
      // offering the toggle rather than erroring.
      runId: run.runId ?? undefined,
      harness: runOwner.current?.harness,
    });
  }, [ownerThreadId, appendMessage, live, run, provider, connections]);

  useEffect(() => {
    if (following) bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, live, run.status, liveAnswer, following]);

  const slashPreset = presetFromSlashText(instruction);
  // A message can be composed (sent now, or queued behind the running turn) when there is a provider and text.
  const canCompose =
    chatHarness.canSend &&
    !!provider &&
    instruction.trim().length > 0 &&
    !(slashPreset && "warning" in slashPreset) &&
    (!enabled || graph.nodes.length > 0 || Boolean(slashPreset && "preset" in slashPreset));
  const canStart = !live && canCompose;
  // Commands (`/exec`, `/read`) wait for the run; only a plain message can be queued.
  const canQueue = live && canCompose && !slashPreset;
  const queueKey = activeThreadId ?? NEW_CHAT_KEY;
  const queued = useMessageQueueStore((state) => state.byThread[queueKey]);
  const queue = useMemo(() => queued ?? [], [queued]);
  // A queue restored after a reload waits for a person, exactly like one behind a stopped turn.
  const queueRestored = useMessageQueueStore((state) => Boolean(state.pausedThreads[queueKey]));
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  // A queue warning describes the text that was refused; it goes when that text, or the conversation, changes.
  useEffect(() => { setQueueNotice(null); }, [instruction, queueKey]);

  /** A `/` Tool was chosen: one run whose first act is the preset (contract §2.4).
      `exec` parks on the approval gate; the user sees the card before anything runs. */
  const onPreset = async (preset: ToolPreset) => {
    if (live || !provider) return;
    const label =
      preset.name === "exec" ? "/exec " + preset.argv.join(" ") : preset.name === "read" ? "/read " + preset.path : "/ls";
    const threadId = activeThreadId ?? adoptNewChat(createThread(label.slice(0, 60), chatHarness.binding));
    appendMessage(threadId, { role: "user", content: label });
    runOwner.current = { threadId, instruction: label, providerLabel: provider.label, harness: NO_HARNESS };
    setInstruction("");
    savedRunFor.current = null;
    // A brand-new conversation hands its chosen mode to the sidecar before the
    // run starts; the sidecar then takes the stricter of its stored mode and this one.
    const permissionMode = activeThreadId ? permission.mode : await permission.adopt(threadId);
    start({
      instruction: "",
      mode: provider.mode,
      step: false,
      cwd: workspace?.rootPath || undefined,
      providerId: provider.id,
      model: selectedModel || undefined,
      tools: { preset, summarize: false, thread_id: threadId, permission_mode: permissionMode },
    });
  };

  const onStart = () => {
    if (canQueue) {
      // A turn is running: the message waits, visibly, and runs after it.
      const refusal = queueRefusal(queueKey, instruction);
      if (refusal === "full") setQueueNotice(t("chat.queue.full", { n: MAX_QUEUED }));
      else if (refusal === "long") setQueueNotice(t("chat.queue.long", { n: MAX_QUEUED_CHARS }));
      else if (useMessageQueueStore.getState().enqueue(queueKey, instruction)) { setQueueNotice(null); setInstruction(""); }
      return;
    }
    if (!canStart || !provider) return;
    if (slashPreset && "preset" in slashPreset) { void onPreset(slashPreset.preset); return; }
    send(instruction.trim());
  };

  /** Send one turn. `shown` is what the chat records when it differs from what the provider receives. */
  const send = (text: string, shown = text, modeOverride?: PermissionMode, keepDraft = false) => {
    if (!provider) return;
    // The thread is born from the first message, not from a "New chat" click,
    // so the list never fills with empty "New chat" rows.
    setFollowing(true);
    const threadId = activeThreadId ?? adoptNewChat(createThread(shown.slice(0, 60), chatHarness.binding));
    // A chat from before the setting existed takes the harness it is about to run with.
    if (activeThreadId) useThreadStore.getState().bindThreadHarness(activeThreadId, chatHarness.binding);
    if (!activeThreadId) void permission.adopt(threadId);
    // What the chat said before this message; read before the new one is recorded.
    const earlier = contextTurns(useThreadStore.getState().messagesByThread[threadId]);
    appendMessage(threadId, { role: "user", content: shown });
    runOwner.current = { threadId, instruction: shown, providerLabel: !enabled ? provider.label : undefined, harness: chatHarness.binding };
    if (!keepDraft) setInstruction("");
    savedRunFor.current = null;
    // In Plan mode the turn names its thread and mode, so the sidecar can end it in a plan that waits for approval.
    const mode = modeOverride ?? permission.mode;
    // Subagents are a harness-off feature; a Plan-mode turn answers directly, so it never starts children.
    const subagentRun = useSubagentStore.getState().enabled && !enabled && mode !== "plan";
    // Chat is never mock: it runs against the connected provider. `provider.id`
    // is also the fallback carried into the graph above — one connection,
    // decided once here, never re-derived by the backend. useRunStream also
    // gets it directly (not re-derived from the graph) so it can report this
    // run's outcome back onto the same connection once it ends.
    start({
      instruction: text,
      mode: provider.mode,
      step: false,
      cwd: workspace?.rootPath || undefined,
      providerId: provider.id,
      model: !enabled || mode === "plan" ? selectedModel || undefined : undefined,
      tools: subagentRun
        ? { subagents: true, thread_id: threadId, permission_mode: mode }
        : mode === "plan" || modeOverride ? { enabled: false, thread_id: threadId, permission_mode: mode } : undefined,
      context: { thread_id: threadId, turns: earlier },
    });
  };

  const pendingSend = useRef<string | null>(null);
  const sendHeld = useRef(send);
  sendHeld.current = send;
  const [releaseTick, setReleaseTick] = useState(0);
  useEffect(() => {
    if (!pendingSend.current || !provider || live) return;
    const text = pendingSend.current;
    pendingSend.current = null;
    sendHeld.current(text);
  }, [provider, live, releaseTick]);

  // A held draft is the person's text: when the limit ends without it being sent, it goes back to the composer.
  const usageLimit = useProviderStore((s) => s.usageLimit);
  const giveBack = (text: string) => setInstruction(instruction.trim() ? `${instruction}
${text}` : text);
  const giveBackRef = useRef(giveBack);
  giveBackRef.current = giveBack;
  useEffect(() => {
    if (usageLimit) return;
    const text = useComposerDraftStore.getState().take();
    if (text) giveBackRef.current(text);
  }, [usageLimit]);

  const [approveBlocked, setApproveBlocked] = useState(false);
  useEffect(() => { if (provider) setApproveBlocked(false); }, [provider]); // the reason is gone once a provider is connected
  const approvePlan = async () => {
    // Approving consumes the plan: only do it when the approved turn can actually be sent. Otherwise say why.
    if (!provider) { setApproveBlocked(true); return; }
    const text = await planArtifact.approve();
    if (text === null) return;
    send(`Carry out this approved plan:\n\n${text}`, "Plan approved. Carry it out.", "ask");
  };

  /** Run the next queued message of this chat. A draft being typed is not touched. */
  const sendNextQueued = () => {
    if (!activeThreadId || live) return; // one turn at a time
    // Taking the message and then failing to send it would lose it: with no provider it stays queued.
    if (!provider) { setQueueNotice(t("chat.queue.noProvider")); return; }
    const next = useMessageQueueStore.getState().takeNext(activeThreadId);
    if (next) send(next.text, next.text, undefined, true);
  };

  // The turn finished normally and its answer is in the chat: the next queued message starts. A stopped or failed
  // turn pauses the queue instead (QueuedMessages offers Send next / Clear queue).
  const drainedFor = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sendNextQueued is rebuilt every render; the guards below make it run once per finished turn.
  useEffect(() => {
    if (live || run.status !== "complete" || !run.runId || !activeThreadId || ownerThreadId !== activeThreadId) return;
    if (drainedFor.current === run.runId || !(useMessageQueueStore.getState().byThread[activeThreadId]?.length)) return;
    if (useMessageQueueStore.getState().pausedThreads[activeThreadId]) return; // restored after a reload: a person resumes it
    if (savedRunFor.current !== run.runId && summarizeRunOutput(run)) return; // wait for the answer to be saved
    drainedFor.current = run.runId;
    sendNextQueued();
  }, [live, run, activeThreadId, ownerThreadId, queue]);
  const queuePaused = !live && (queueRestored || (runInCurrentChat && (run.status === "error" || run.status === "stopped")));

  const firstSession = messages.length === 0 && !live;
  const setupSession = firstSession && (loadState !== "ready" || !provider);
  const readyName = loadState === "ready" && provider
    ? (connection?.provider === "ollama" && connection.residence === "local" ? t("onboard.localOllamaTitle") : provider.label)
    : undefined;
  const sendKeys = mac ? "Cmd+Enter" : "Ctrl+Enter";
  useEffect(() => {
    if (firstSession && loadState === "ready" && provider) composerRef.current?.focus();
  }, [firstSession, loadState, provider]);
    const gateSeg = run.plan?.find((s) => s.state === "gate" && s.gate);
  // Live action line: only what `run.plan[cursor]` actually carries. No harness
  // → wait on the provider; with a harness → node / phase / tool / step clock.
  const liveAction = enabled ? liveActionParts(run.plan[run.cursor], Date.now()) : undefined;
  return (
    <div className="oh-agent-stage flex h-full min-h-0 flex-col">
      {live && !runInCurrentChat && (
        <div className="flex-none border-b border-line-soft px-4 py-2">
          <Notice action={<Button size="sm" onClick={() => ownerThreadId && useThreadStore.getState().selectThread(ownerThreadId)}>Return to running chat</Button>}>
            A turn is still running in another chat.
          </Notice>
        </div>
      )}
      <div
        onScroll={(event) => {
          const element = event.currentTarget;
          setFollowing(element.scrollHeight - element.scrollTop - element.clientHeight < 100);
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 lg:px-12"
      >
        {messages.length === 0 && !live ? (
          <FirstSession
            readyLabel={readyName}
            harnessName={activeBundle?.manifest?.name}
            direct={!enabled}
            onSuggest={applySuggestion}
          />
        ) : (
          <>
          <h1 className="sr-only">Chat</h1>
          <div role="log" aria-label="Conversation" aria-busy={live || undefined} className="mx-auto flex max-w-[760px] flex-col gap-6 pb-6 pt-3">
            {messages.map((m, index) => m.role === "system" ? (
              <p key={m.id} data-testid="harness-change" className="flex flex-wrap items-center gap-x-3 gap-y-1 self-stretch text-meta text-ink-mute">
                <span aria-hidden className="h-px min-w-6 flex-1 bg-line-soft" />
                <span className="max-w-[60ch] text-center">{m.content}</span>
                {index === messages.length - 1 && canForkForHarness(messages) && !live && (
                  <Button size="sm" variant="ghost" onClick={() => activeThreadId && moveHarnessChangeToNewChat(activeThreadId)}>
                    Move to a new chat
                  </Button>
                )}
                <span aria-hidden className="h-px min-w-6 flex-1 bg-line-soft" />
              </p>
            ) : (
              <div
                key={m.id}
                className={[
                  "flex min-w-0 max-w-[95%] flex-col gap-1.5 sm:max-w-[88%]",
                  m.role === "user" ? "self-end px-4 py-3 oh-agent-message--user" : "self-start pl-4 oh-agent-message--assistant",
                ].join(" ")}
              >
                <span className="text-body font-medium text-ink-mute">
                  {m.role === "user" ? "You" : m.providerLabel ? `OHarness · ${m.providerLabel}` : "OHarness"}
                </span>
                {m.role === "user" ? (
                  <div className="max-w-[68ch] whitespace-pre-wrap text-reading wrap-anywhere text-ink">{m.content}</div>
                ) : (
                  <AssistantMarkdown text={m.content} />
                )}
                <MessageActions content={m.content} onReuse={!live ? () => applySuggestion(m.content) : undefined} />
                {m.role === "assistant" && m.runId && (
                  <HistoricalRunDetail
                    runId={m.runId}
                    // The run that just finished is still in memory: hand it
                    // over (and the detail the person already opened) so this
                    // is its only control and it needs no round trip.
                    run={m.runId === run.runId && !live ? run : undefined}
                    elapsed={m.runId === run.runId && !live ? elapsed : undefined}
                    defaultOpen={m.runId === run.runId && !live ? showRunDetail : false}
                  />
                )}
              </div>
            ))}

            {live && runInCurrentChat && (
              <div className="flex flex-col gap-1">
                <ThinkingStatus
                  state={gateSeg ? "waiting" : "thinking"}
                  detail={enabled ? undefined : t("chat.thinking.waitingProvider")}
                  action={liveAction}
                  elapsed={elapsed}
                  tokens={run.totals.tokens}
                />
                {liveAnswer && (
                  <div role="region" aria-label="Live answer" className="mt-3">
                    <AssistantMarkdown text={liveAnswer} />
                  </div>
                )}
                {gateSeg && (
                  <div className="mt-2">
                    <Gate segment={gateSeg} onResolve={resolveGate} />
                  </div>
                )}
              </div>
            )}

            {runInCurrentChat && policyRefusals(run).map((refusal) => (
              <Notice key={refusal.callId} tone="warn">
                <p><strong>Not run:</strong> <code className="t-code wrap-anywhere">{refusal.command}</code></p>
                <p className="mt-1 wrap-anywhere">{refusal.note} Preset: {isPermissionMode(refusal.mode) ? PERMISSION_LABEL[refusal.mode] : refusal.mode}.</p>
              </Notice>
            ))}

            {runInCurrentChat && run.planNotSaved && !live && (
              <Notice tone="warn">
                The plan could not be saved, so there is nothing to approve. Send your message again to get a new plan.
              </Notice>
            )}

            {planArtifact.plan && !live && (
              <PlanArtifactCard text={planArtifact.plan.text} busy={planArtifact.busy} error={planArtifact.error ?? (approveBlocked && !provider ? t("chat.plan.noProvider") : null)}
                onApprove={() => void approvePlan()} onDiscard={() => void planArtifact.discard()} />
            )}

            {runInCurrentChat && (run.status === "error" || run.status === "stopped") && (
              <Notice
                tone={run.status === "error" ? "fault" : "info"}
                action={runOwner.current?.instruction ? <Button size="sm" onClick={() => applySuggestion(runOwner.current!.instruction)}>Reuse instruction</Button> : undefined}
              >
                {run.status === "error" && run.failure ? (
                  <ProviderErrorLines code={run.failure} />
                ) : (
                  <>
                    <p>{run.status === "error" ? "The turn failed. Check the provider connection, then reuse your instruction to try again." : (run.budget ? t("run.notice.ceiling") : "The turn stopped. You can reuse your instruction when ready.")}</p>
                    {run.notices?.map((notice, index) => <p key={index} className="mt-1 wrap-anywhere">{notice}</p>)}
                  </>
                )}
              </Notice>
            )}

            {showStageDetailControl && <RunDetailToggle open={showRunDetail} onToggle={() => setShowRunDetail((v) => !v)} controlsId={stageDetailId} />}

            {showStageDetailControl && showRunDetail && (
              <RunDetailRegion id={stageDetailId}>
                <Transcript run={run} onResolve={resolveGate} elapsed={elapsed} />
              </RunDetailRegion>
            )}

            <div ref={bottomRef} />
          </div>
          </>
        )}
      </div>

      {!setupSession && (
      <div className="flex-none px-3 pb-4 pt-2 sm:px-6">
        {!following && <div className="mb-2 text-center"><Button size="sm" onClick={() => setFollowing(true)}>Jump to latest</Button></div>}
        <div className="oh-agent-composer mx-auto max-w-[820px]">
          {chatHarness.status.state === "missing" && (
            <div className="px-3 pb-2">
              <Notice tone="fault" action={<Button size="sm" onClick={() => chatHarness.choose(NO_HARNESS)}>Continue without a harness</Button>}>
                {chatHarness.status.name} isn't available. It may have been deleted, or the list of harnesses couldn't load. Choose another harness, or continue without one.
              </Notice>
            </div>
          )}
          {queueNotice && <Notice tone="warn" className="mb-2">{queueNotice}</Notice>}
          <QueuedMessages items={queue} paused={queuePaused} restored={queueRestored} onRemove={(id) => useMessageQueueStore.getState().remove(queueKey, id)}
            onClear={() => useMessageQueueStore.getState().clear(queueKey)} onSendNext={sendNextQueued} />
          <ChatFallbackNotice className="mb-2" />
          <ComposerUsageLimit
            draft={instruction}
            onHoldDraft={() => setInstruction("")}
            onRelease={(text) => {
              pendingSend.current = text;
              useProviderStore.getState().clearUsageLimit();
              setReleaseTick((n) => n + 1);
            }}
            onCancelHold={giveBack}
          />
          <ChatComposer
            key={activeThreadId ?? "no-thread"}
            inputRef={composerRef}
            value={instruction}
            onChange={setInstruction}
            onSend={onStart}
            skills={activeBundle?.content?.skills}
            live={live}
            tools={chatTools}
            onPreset={onPreset}
            compact={firstSession && !runSettingsOpen}
            placeholder={firstSession ? t("onboard.composerPlaceholder") : undefined}
            permissionMode={permission.mode}
            onPermissionModeChange={(mode) => void permission.setMode(mode)}
            permissionNotice={permission.error}
            workspaceTrust={!chatTools.workspace ? undefined : { workspaceName: chatTools.workspace.name, trusted: trust.trusted, onChange: (value) => void trust.setTrusted(value), error: trust.error }}
          />
          {!firstSession && chatTools.loading && <p role="status" className="px-4 py-1 text-meta text-ink-mute">Checking workspace tools…</p>}
          {!firstSession && chatTools.error && <p role="status" className="px-4 py-1 text-meta text-warn-text">Workspace tools unavailable. Text chat is still available. {chatTools.error}</p>}
          {!firstSession && chatTools.capabilities && <p className="px-4 py-1 text-meta text-ink-mute">{chatTools.capabilities.reason === "ok" ? "Workspace tools available in / commands" : chatTools.capabilities.reason === "cli-adapter" ? "Workspace tools are managed by this provider’s CLI" : "This connection does not offer workspace tools"}</p>}
          {firstSession ? (
          <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 pb-2.5 pt-1">
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={runSettingsOpen}
              aria-controls={runSettingsId}
              onClick={() => setRunSettingsOpen((open) => !open)}
            >
              {t("onboard.runSettings")}
            </Button>
            <span className="flex-1" />
            <span className="text-meta text-ink-mute max-sm:hidden">{t("onboard.sendHint", { keys: sendKeys })}</span>
            <Button
              iconOnly
              size="lg"
              variant="primary"
              disabled={!canStart}
              className="disabled:bg-sub-300 disabled:text-ink disabled:opacity-100 disabled:hover:bg-sub-300 disabled:hover:text-ink disabled:active:bg-sub-300"
              onClick={onStart}
              title={!canStart ? t("onboard.sendEmpty") : t("onboard.send")}
              aria-label={t("onboard.send")}
              icon={<ArrowUp size={16} strokeWidth={2.2} aria-hidden />}
            />
          </div>
          {runSettingsOpen && (
            <div id={runSettingsId} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line-soft px-2.5 py-2">
              <HarnessBar />
              <ChatProviderPicker disabled={live} modelAppliesToChat={!enabled || permission.mode === "plan"} onConnect={() => goToProviders("providers")} />
              <SubagentToggle unavailable={enabled ? "harness" : permission.mode === "plan" ? "plan" : undefined} />
              <WorkspacePicker />
              {enabled && workspace?.rootPath && <WorktreeToggle disabled={live} />}
              {enabled && <FlowToggle />}
              <RunBudgetField />
              <ToolHooksButton />
            </div>
          )}
          </>
          ) : (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 pb-2.5 pt-1">
            <fieldset disabled={live} aria-label="Run settings" className="contents disabled:opacity-60">
            <HarnessBar />
            <SubagentToggle unavailable={enabled ? "harness" : permission.mode === "plan" ? "plan" : undefined} />
            <ChatProviderPicker disabled={live} modelAppliesToChat={!enabled || permission.mode === "plan"} onConnect={() => goToProviders("providers")} />
            <WorkspacePicker />
            {enabled && workspace?.rootPath && <WorktreeToggle disabled={live} />}
            {enabled && <FlowToggle />}
            <RunBudgetField />
            <ToolHooksButton />
            </fieldset>
            <span className="flex-1" />
            {missing ? (
              <Button variant="primary" size="lg" onClick={() => { performInPlace(missing.step); requestProviderSetup(missing.id); }} title={missing.id ? `${missing.text}. Opens Providers.` : missing.text} className="min-w-0 max-w-[240px]">
                <span className="truncate">{missing.text}</span>
              </Button>
            ) : live ? (
              <>
                <span className="flex items-center gap-1.5 text-meta text-ink-mute max-sm:hidden">
                  <KbdChord caps={chordCaps("Mod+Enter", mac)} /> to send
                </span>
                <Button size="lg" disabled={!canQueue} onClick={onStart} aria-label="Queue message"
                  title={canQueue ? "Queue this message to run after the current turn" : "Type a message to queue it"}>Queue</Button>
                <Button iconOnly size="lg" onClick={stop} aria-label="Stop run" title="Stop run" icon={<Square size={11} strokeWidth={2} fill="currentColor" aria-hidden />} />
              </>
            ) : (
              <>
                <span className="flex items-center gap-1.5 text-meta text-ink-mute max-sm:hidden">
                  <KbdChord caps={chordCaps("Mod+Enter", mac)} /> to send
                </span>
                <Button
                  iconOnly
                  size="lg"
                  variant="primary"
                  disabled={!canStart}
                  onClick={onStart}
                  title={!canStart ? "Type a message to send" : "Send message"}
                  aria-label="Send message"
                  icon={<ArrowUp size={16} strokeWidth={2.2} aria-hidden />}
                />
              </>
            )}
          </div>
          )}
          {!firstSession && (
          <p className="px-4 pb-2 text-meta text-ink-mute">{enabled ? "Harness agents use their pinned models or connection defaults. " : `Model: ${selectedModel || connection?.defaultModel || "provider default"}. `}Each turn sends your instruction; earlier messages are not included automatically.</p>
          )}
        </div>
      </div>
      )}
    </div>
  );
}
