"use client";
import { useRef } from "react";
import { PropertiesPanel } from "@/components/sidebar/PropertiesPanel";
import { useCanvasStore } from "@/store/canvasStore";
import { useStudioNiloStore } from "@/store/studioNiloStore";
import { useT } from "@/i18n/store";
import { StudioNiloPanel } from "./StudioNiloPanel";

const TABS = ["inspector", "studioNilo"] as const;

/** The Studio editor's right column: Inspector or Nilo, one at a time. */
export function StudioSidePanel() {
  const tab = useStudioNiloStore((s) => s.tab);
  const setTab = useStudioNiloStore((s) => s.setTab);
  const hasSelection = useCanvasStore((s) => s.selectedNodeId !== null);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const tt = useT();

  const label = (id: (typeof TABS)[number]) =>
    id === "studioNilo" ? "Nilo" : tab === "studioNilo" && hasSelection ? tt("studio.side.inspectorSelected") : tt("studio.side.inspector");

  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const next =
      e.key === "ArrowRight" ? TABS[(i + 1) % TABS.length]
      : e.key === "ArrowLeft" ? TABS[(i + TABS.length - 1) % TABS.length]
      : e.key === "Home" ? TABS[0]
      : e.key === "End" ? TABS[TABS.length - 1]
      : null;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    refs.current[next]?.focus();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label={tt("studio.side.tabs")} onKeyDown={onKeyDown} className="flex min-h-panelhead flex-none items-center gap-1 border-b border-line-soft bg-sub-100 px-1.5">
        {TABS.map((t) => (
          <button
            key={t}
            ref={(el) => {
              refs.current[t] = el;
            }}
            type="button"
            role="tab"
            id={`side-tab-${t}`}
            aria-selected={tab === t}
            aria-controls="side-tabpanel"
            tabIndex={tab === t ? 0 : -1}
            onClick={() => setTab(t)}
            className={`h-control-sm rounded-control px-2 text-body max-sm:h-control-lg ${
              tab === t ? "bg-sub-300 font-medium text-ink shadow-[inset_0_-2px_0_var(--signal)]" : "text-ink-mute hover:bg-sub-200 hover:text-ink"
            }`}
          >
            {label(t)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="side-tabpanel" aria-labelledby={`side-tab-${tab}`} className="min-h-0 flex-1">
        {tab === "studioNilo" ? <StudioNiloPanel /> : <PropertiesPanel />}
      </div>
    </div>
  );
}
