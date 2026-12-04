"use client";
import { Play, Redo2, Square, Undo2 } from "lucide-react";
import { useCanvasStore } from "@/store/canvasStore";
import { chordCaps, useIsMac } from "@/components/shell/keys";
import { Button, KbdChord, Segmented } from "@/components/ui";
import type { ExecutionMode } from "@/lib/types";
import { useT } from "@/i18n/store";
import type { MessageKey } from "@/i18n/translate";

/**
 * The run bar: the one place for transport and history. Run is the editor's
 * single primary action once there is a flow to run; before that it is a plain,
 * disabled button (the empty canvas's own card holds the one primary), and the
 * simulated/connected switch waits for something to run. File actions live in
 * the actions bar and bundle checks in the dock, so nothing is offered twice;
 * everything here is also in the command palette.
 */

const MODES: { id: Extract<ExecutionMode, "mock" | "live">; label: MessageKey; hint: MessageKey }[] = [
  { id: "mock", label: "studio.toolbar.mockLabel", hint: "studio.toolbar.mockHint" },
  { id: "live", label: "studio.toolbar.liveLabel", hint: "studio.toolbar.liveHint" },
];

interface Props {
  onRun: () => void;
  onStop: () => void;
  /** Controls only, to sit in another bar (the Studio editor's header) instead of in a bar of their own. */
  inline?: boolean;
}

export function Toolbar({ onRun, onStop, inline = false }: Props) {
  const t = useT();
  const mac = useIsMac();
  const { nodes, executionMode, isRunning, setExecutionMode, undo, redo, canUndo, canRedo } = useCanvasStore();
  const runnable = nodes.length > 0;
  const undoable = canUndo();
  const redoable = canRedo();
  // An empty canvas with nothing to take back has no use for history: hide it instead of showing two dead buttons.
  const showHistory = runnable || undoable || redoable;
  const runCaps = chordCaps("Mod+Enter", mac);
  const undoCaps = chordCaps("Mod+Z", mac).join(" ");
  const redoCaps = chordCaps("Mod+Shift+Z", mac).join(" ");

  const controls = (
      <div role="toolbar" aria-label={t("studio.toolbar.runHistory")} className={inline ? "flex flex-none items-center gap-2" : "flex min-h-control-lg flex-wrap items-center gap-2 px-2 py-1"}>
        {isRunning ? (
          <Button onClick={onStop} icon={<Square size={10} strokeWidth={0} fill="currentColor" aria-hidden />}>
            {t("studio.toolbar.stop")}
          </Button>
        ) : (
          <Button variant={runnable ? "primary" : "secondary"} onClick={onRun} disabled={!runnable} aria-describedby={runnable ? undefined : "run-reason"} icon={<Play size={11} strokeWidth={0} fill="currentColor" aria-hidden />}>
            {t("studio.toolbar.run")}
            {runnable && <KbdChord caps={runCaps} className="max-sm:hidden [&_kbd]:border-[color-mix(in_oklab,var(--signal-fill-ink)_45%,transparent)] [&_kbd]:bg-transparent [&_kbd]:text-signal-fill-ink" />}
          </Button>
        )}

        {runnable && (
          <>
            <Segmented
              label={t("studio.toolbar.mode")}
              value={executionMode === "mock" ? "mock" : "live"}
              onChange={setExecutionMode}
              options={MODES.map((m) => ({ value: m.id, label: t(m.label), hint: t(m.hint), disabled: isRunning }))}
            />

            <span className="mx-1 h-4 w-px bg-line max-sm:hidden" aria-hidden />
          </>
        )}

        {!runnable && !isRunning && <span id="run-reason" className={inline ? "t-meta text-ink-mute max-md:hidden" : "t-meta text-ink-mute"}>{t("studio.toolbar.addNode")}</span>}

        {showHistory && (
          <>
            <Button iconOnly variant="ghost" aria-label={t("studio.toolbar.undo")} title={undoable ? t("studio.toolbar.undoTitle", { keys: undoCaps }) : t("studio.toolbar.undoEmpty")} onClick={undo} disabled={isRunning || !undoable} icon={<Undo2 size={14} strokeWidth={1.6} aria-hidden />} />
            <Button iconOnly variant="ghost" aria-label={t("studio.toolbar.redo")} title={redoable ? t("studio.toolbar.redoTitle", { keys: redoCaps }) : t("studio.toolbar.redoEmpty")} onClick={redo} disabled={isRunning || !redoable} icon={<Redo2 size={14} strokeWidth={1.6} aria-hidden />} />
          </>
        )}
      </div>
  );
  if (inline) return controls;
  return (
    <section aria-label={t("studio.toolbar.controls")} className="flex-none border-b border-line bg-sub-100">
      {controls}
    </section>
  );
}
