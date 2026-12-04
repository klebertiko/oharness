"use client";
/* The Studio editor's header, one row: back, where this harness came from and whether
   it is saved, then the actions. The name lives in the title bar, and starting a new
   harness in the destination list, so neither is repeated here. Run belongs to the run
   bar above and file checks to the dock below. Save is a plain button: the editor's one
   primary is "ask Nilo" on an empty canvas and Run once there is a flow. Everything that
   is about the file (open a bundled harness, save a copy, discard, delete) sits in one
   File menu; discarding and deleting always confirm. An empty canvas already asks Nilo in
   its own card, so the header does not repeat it. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, MessageSquare, Save, Sparkles } from "lucide-react";
import { useCanvasStore } from "@/store/canvasStore";
import { useStudioNiloStore } from "@/store/studioNiloStore";
import { useHarnessSessionStore } from "@/store/harnessSessionStore";
import { useShellStore } from "@/components/shell/shellStore";
import { Badge, Button, Notice } from "@/components/ui";
import { Menu, type MenuItem } from "@/components/ui/Menu";
import { Toolbar } from "@/components/toolbar/Toolbar";
import { useT } from "@/i18n/store";
import { cn } from "@/lib/utils";
import { openStudioExample, useStudioInChat } from "@/lib/studio";
import { discardStudioChanges, removeSavedHarness, saveHarnessAs, saveHarnessNow, useStudioDocsStore } from "@/lib/studioDocuments";
import { fetchStudioExamples, studioOrigin, type StudioExample } from "@/lib/studioExamples";

const ORIGIN_LABEL = { saved: "studio.origin.saved", example: "studio.origin.example", draft: "studio.origin.draft" } as const;

/** A label that gives way to the icon when the bar is narrow; the name stays for assistive tech. */
const Label = ({ children, at }: { children: ReactNode; at: "3xl" | "6xl" }) => (
  <span className={at === "3xl" ? "@max-3xl:sr-only" : "@max-6xl:sr-only"}>{children}</span>
);

const noop = () => {};

/** One header for the editor: back, run and history, where the draft stands, then save and the file menu. */
export function StudioActionsBar({ onRun = noop, onStop = noop }: { onRun?: () => void; onStop?: () => void } = {}) {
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

  useEffect(() => {
    let alive = true;
    void fetchStudioExamples().then(
      (list) => alive && setExamples(list),
      () => alive && setExamples([]),
    );
    return () => {
      alive = false;
    };
  }, []);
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
  const exampleItems: MenuItem[] =
    examples === null
      ? [{ id: "loading", label: t("studio.bar.loadingBundled"), disabled: true }]
      : examples.length === 0
        ? [{ id: "none", label: t("studio.bar.noBundled"), disabled: true }]
        : examples.map((ex) => ({ id: ex.id, label: ex.name, onSelect: () => chooseExample(ex.id) }));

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
  const fileItems: MenuItem[] = [
    { id: "bundled", label: t("studio.bar.openBundled"), disabled: locked, items: exampleItems },
    { id: "saveas", label: t("studio.bar.saveAs"), disabled: locked, onSelect: startSaveAs },
    { id: "discard", label: t("studio.bar.discard"), disabled: locked || !canDiscard, onSelect: () => { setPending("discard"); setNote(null); } },
    ...(canDelete ? [{ id: "delete", label: deleteLabel, disabled: locked, onSelect: () => { setPending("delete"); setNote(null); } }] : []),
  ];
  const hasBlocks = nodes.length > 0;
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
        <Toolbar inline onRun={onRun} onStop={onStop} />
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

        {hasBlocks && (
          <Button onClick={openStudioNilo} title={t("studio.bar.askNilo")} icon={<Sparkles size={14} aria-hidden />}>
            <Label at="3xl">{t("studio.bar.askNilo")}</Label>
          </Button>
        )}
        {hasBlocks && (
          <Button onClick={useStudioInChat} disabled={isRunning} title={t("studio.bar.useInChat")} icon={<MessageSquare size={14} aria-hidden />}>
            <Label at="6xl">{t("studio.bar.useInChat")}</Label>
          </Button>
        )}
        <Button onClick={() => void run(saveHarnessNow, t("studio.bar.saved"))} disabled={locked} icon={<Save size={14} aria-hidden />}>
          {t("studio.bar.save")}
        </Button>
        <Menu label={t("studio.bar.fileMenu")} hint={t("studio.bar.fileMenuHint")} items={fileItems} align="end" />      </div>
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
