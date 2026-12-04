"use client";
/* The Studio editor's header, one row: back, where this harness came from and whether
   it is saved, then the actions, grouped by intent. The name lives in the title bar, and
   starting a new harness in the destination list, so neither is repeated here. Run belongs
   to the run bar above and file checks to the dock below. Rare and destructive actions
   are icon-only and sit apart; discarding and deleting always confirm. */
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, ChevronDown, Layers, MessageSquare, Save, SaveAll, Sparkles, Trash2, Undo2 } from "lucide-react";
import { useCanvasStore } from "@/store/canvasStore";
import { useStudioNiloStore } from "@/store/studioNiloStore";
import { useHarnessSessionStore } from "@/store/harnessSessionStore";
import { useShellStore } from "@/components/shell/shellStore";
import { Badge, Button, Notice } from "@/components/ui";
import { Combobox, type ComboOption } from "@/components/ui/Combobox";
import { useT } from "@/i18n/store";
import { cn } from "@/lib/utils";
import { openStudioExample, useStudioInChat } from "@/lib/studio";
import { discardStudioChanges, removeSavedHarness, saveHarnessAs, saveHarnessNow, useStudioDocsStore } from "@/lib/studioDocuments";
import { fetchStudioExamples, studioOrigin, type StudioExample } from "@/lib/studioExamples";

const ORIGIN_LABEL = { saved: "studio.origin.saved", example: "studio.origin.example", draft: "studio.origin.draft" } as const;

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1">
      {children}
    </div>
  );
}

/** A label that gives way to the icon when the bar is narrow; the name stays for assistive tech. */
const Label = ({ children, at }: { children: ReactNode; at: "3xl" | "6xl" }) => (
  <span className={at === "3xl" ? "@max-3xl:sr-only" : "@max-6xl:sr-only"}>{children}</span>
);

export function StudioActionsBar() {
  const t = useT();
  const { harnessMeta, nodes, isRunning } = useCanvasStore();
  const bundleId = useHarnessSessionStore((s) => s.activeBundle?.manifest?.id);
  const { saveState, dirty } = useStudioDocsStore();
  const setStudioView = useShellStore((s) => s.setStudioView);
  const openStudioNilo = useStudioNiloStore((s) => s.openStudioNilo);

  const origin = studioOrigin(harnessMeta.id, bundleId);
  const [pending, setPending] = useState<null | "saveas" | "discard" | "delete">(null);
  const [copyName, setCopyName] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [examples, setExamples] = useState<StudioExample[] | null>(null);
  const copyRef = useRef<HTMLInputElement>(null);

  const status =
    saveState === "saving" ? t("studio.bar.saving")
      : saveState === "error" ? t("studio.bar.saveError")
        : dirty ? t("studio.bar.unsaved")
          : harnessMeta.id ? t("studio.bar.saved") : t("studio.bar.notSavedYet");
  const unsaved = saveState === "saving" || saveState === "error" || dirty || !harnessMeta.id;

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setNote(null);
    try {
      await action();
      if (done) setNote({ tone: "ok", text: done });
      setPending(null);
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message || t("studio.bar.didntWork") });
    } finally {
      setBusy(false);
    }
  };

  const loadExamples = () => {
    if (!examples) void fetchStudioExamples().then(setExamples, () => setExamples([]));
  };
  const chooseExample = (id: string) => {
    const example = examples?.find((e) => e.id === id);
    if (!example) return;
    setNote(null);
    try {
      openStudioExample(example);
      setNote({ tone: "ok", text: t("studio.bar.openedCopy", { name: example.name }) });
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    }
  };
  const exampleOptions: ComboOption[] = (examples ?? []).map((ex) => ({ id: ex.id, label: ex.name, detail: ex.description || undefined }));

  const startSaveAs = () => {
    setCopyName(harnessMeta.id ? t("studio.bar.copySuffix", { name: harnessMeta.name }) : harnessMeta.name);
    setPending("saveas");
    setNote(null);
  };
  const submitSaveAs = (e: FormEvent) => {
    e.preventDefault();
    void run(() => saveHarnessAs(copyName), t("studio.bar.savedAs", { name: copyName.trim() }));
  };

  const locked = isRunning || busy;
  const deleteLabel = origin === "draft" ? t("studio.bar.deleteDraft") : t("studio.bar.delete");
  const canDelete = origin !== "example";
  const canDiscard = origin !== "saved" || dirty || saveState === "error";
  const confirmAction = () => {
    if (pending === "discard" || origin !== "saved") return run(discardStudioChanges);
    return run(() => removeSavedHarness(harnessMeta.id!));
  };

  return (
    <div className="@container flex-none border-b border-line bg-sub-100">
      <div className="flex min-h-12 items-center gap-2 px-3 py-1.5">
        <Button variant="ghost" onClick={() => setStudioView("overview")} title={t("studio.bar.back")} icon={<ArrowLeft size={14} aria-hidden />}>
          <Label at="3xl">{t("studio.bar.back")}</Label>
        </Button>
        <div className="min-w-0 flex-1">
          {/* The name lives in the title bar, where it is edited; the heading stays for assistive tech. */}
          <h1 className="sr-only">{harnessMeta.name}</h1>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Badge>{t(ORIGIN_LABEL[origin])}</Badge>
            <span role="status" className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-body", saveState === "error" ? "text-fault-text" : "text-ink-mute")}>
              <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", unsaved ? "bg-ink-mute" : "bg-signal")} />
              {status}
            </span>
          </div>
        </div>

        <Combobox
          label={t("studio.bar.bundledList")}
          triggerLabel={t("studio.bar.openBundled")}
          title={t("studio.bar.openBundled")}
          value={null}
          options={exampleOptions}
          onChange={chooseExample}
          onOpenChange={(open) => open && loadExamples()}
          status={examples ? "ready" : "loading"}
          loadingText={t("studio.bar.loadingBundled")}
          emptyText={t("studio.bar.noBundled")}
          header={t("studio.bar.bundledHeader")}
          width={320}
          disabled={locked}
          triggerClassName="h-control-md px-3 text-title font-medium text-ink-dim hover:text-ink max-sm:h-control-lg"
          trigger={
            <>
              <Layers size={14} aria-hidden />
              <Label at="6xl">{t("studio.bar.openBundled")}</Label>
              <ChevronDown size={12} aria-hidden className="@max-6xl:hidden" />
            </>
          }
        />
        <Button onClick={openStudioNilo} title={t("studio.bar.askNilo")} icon={<Sparkles size={14} aria-hidden />}>
          <Label at="3xl">{t("studio.bar.askNilo")}</Label>
        </Button>
        <Button onClick={useStudioInChat} disabled={nodes.length === 0 || isRunning} title={t("studio.bar.useInChat")} icon={<MessageSquare size={14} aria-hidden />}>
          <Label at="6xl">{t("studio.bar.useInChat")}</Label>
        </Button>

        <span aria-hidden className="mx-0.5 h-5 w-px flex-none bg-line" />

        <Group label={t("studio.bar.groupRemove")}>
          <Button
            iconOnly
            variant="ghost"
            aria-label={t("studio.bar.discard")}
            title={t("studio.bar.discard")}
            onClick={() => { setPending("discard"); setNote(null); }}
            disabled={locked || !canDiscard}
            icon={<Undo2 size={14} aria-hidden />}
          />
          {canDelete && (
            <Button iconOnly variant="ghost" aria-label={deleteLabel} title={deleteLabel} onClick={() => { setPending("delete"); setNote(null); }} disabled={locked} icon={<Trash2 size={14} aria-hidden />} />
          )}
        </Group>
        <Group label={t("studio.bar.groupSave")}>
          <Button onClick={startSaveAs} disabled={locked} title={t("studio.bar.saveAs")} icon={<SaveAll size={14} aria-hidden />}>
            <Label at="6xl">{t("studio.bar.saveAs")}</Label>
          </Button>
          <Button variant="primary" onClick={() => void run(saveHarnessNow, t("studio.bar.saved"))} disabled={locked} icon={<Save size={14} aria-hidden />}>
            {t("studio.bar.save")}
          </Button>
        </Group>
      </div>
      {pending === "saveas" && (
        <form onSubmit={submitSaveAs} className="flex flex-wrap items-center gap-2 border-t border-line-soft px-3 py-2">
          <label htmlFor="studio-copy-name" className="text-body text-ink-mute">{t("studio.bar.saveCopyAs")}</label>
          <input
            ref={copyRef}
            id="studio-copy-name"
            aria-label={t("studio.bar.copyNameAria")}
            value={copyName}
            autoFocus
            onChange={(e) => setCopyName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") setPending(null); }}
            className="h-control-md min-w-48 max-w-[320px] flex-1 rounded-control border border-line-strong bg-sub-200 px-2 text-title text-ink focus-visible:border-signal max-sm:h-control-lg"
          />
          <Button type="submit" variant="primary" disabled={busy || !copyName.trim()}>{t("studio.bar.saveCopy")}</Button>
          <Button variant="ghost" onClick={() => setPending(null)}>{t("common.cancel")}</Button>
          <p className="basis-full text-meta text-ink-mute">
            {origin === "saved" ? t("studio.bar.copyNoteSaved") : t("studio.bar.copyNoteBundled")}
          </p>
        </form>
      )}
      {(pending === "discard" || pending === "delete") && (
        <div
          role="group"
          aria-label={pending === "discard" ? t("studio.bar.confirmDiscard") : t("studio.bar.confirmDelete")}
          onKeyDown={(e) => { if (e.key === "Escape") setPending(null); }}
          className="flex flex-wrap items-center gap-3 border-t border-line-soft px-3 py-2"
        >
          <p className="min-w-0 flex-1 text-title text-ink wrap-anywhere">
            {pending === "discard"
              ? origin === "saved"
                ? t("studio.bar.discardSaved", { name: harnessMeta.name })
                : t("studio.bar.discardUnsaved", { name: harnessMeta.name })
              : origin === "saved"
                ? t("studio.bar.deleteSaved", { name: harnessMeta.name })
                : t("studio.bar.deleteUnsaved", { name: harnessMeta.name })}
          </p>
          {/* Cancel is the default focus; the destructive button names the action. */}
          <Button autoFocus onClick={() => setPending(null)}>{t("common.cancel")}</Button>
          <Button variant="danger" disabled={busy} onClick={() => void confirmAction()}>
            {pending === "discard" ? t("studio.bar.discardChanges") : t("studio.bar.deleteHarness")}
          </Button>
        </div>
      )}
      {note && (
        <Notice tone={note.tone === "error" ? "fault" : "info"} className="m-2 mt-0">
          {note.text}
        </Notice>
      )}
    </div>
  );
}
