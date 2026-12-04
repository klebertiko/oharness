"use client";

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Button, ListRow } from "@/components/ui";
import { ConnectionList } from "@/components/providers/ConnectionList";
import { useProviderStore } from "@/components/providers/providerStore";
import { useForjaNav, type ForjaTab } from "@/factory/forjaNav";
import { useT } from "@/i18n/store";
import { useCanvasStore } from "@/store/canvasStore";
import { useHarnessSessionStore } from "@/store/harnessSessionStore";
import { studioOrigin } from "@/lib/studioExamples";
import type { MessageKey } from "@/i18n/translate";
import { newStudioHarness } from "@/lib/studio";
import { openSavedHarness, useStudioDocsStore } from "@/lib/studioDocuments";
import { currentPath, navigate } from "./routes";
import { useShellStore } from "./shellStore";

export const SETTINGS: { path: string; label: MessageKey }[] = [
  { path: "/settings/general", label: "shell.settings.general" },
  { path: "/settings/providers", label: "shell.settings.providers" },
  { path: "/settings/shortcuts", label: "shell.settings.shortcuts" },
  { path: "/settings/permissions", label: "shell.settings.permissions" },
  { path: "/settings/plugins", label: "shell.settings.plugins" },
  { path: "/settings/data", label: "shell.settings.data" },
  { path: "/settings/advanced", label: "shell.settings.advanced" },
];

const FORJA: { id: ForjaTab; label: MessageKey }[] = [
  { id: "inbox", label: "forja.tab.inbox" },
  { id: "board", label: "forja.tab.board" },
  { id: "runs", label: "forja.tab.runs" },
  { id: "blueprint", label: "forja.nav.blueprint" },
  { id: "metrics", label: "forja.tab.metrics" },
  { id: "improvements", label: "forja.nav.improvements" },
  { id: "setup", label: "forja.tab.setup" },
];


export function settingsSectionLabel(section: string | undefined): MessageKey {
  const path = `/settings/${section || "general"}`;
  return SETTINGS.find((item) => item.path === path)?.label ?? "shell.settings.general";
}

function ListShell({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col border-l border-line-soft px-2">
      <div className="flex flex-none flex-col gap-2 px-1 pt-3 pb-2">
        <h2 className="t-heading text-ink">{title}</h2>
        {action}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">{children}</div>
    </section>
  );
}

const CURRENT_ORIGIN = { saved: "studio.list.current", example: "studio.origin.example", draft: "studio.origin.draft" } as const satisfies Record<string, MessageKey>;

function StudioList() {
  const t = useT();
  const items = useStudioDocsStore((s) => s.items);
  const refresh = useStudioDocsStore((s) => s.refresh);
  const setStudioView = useShellStore((s) => s.setStudioView);
  const studioView = useShellStore((s) => s.studioView);
  const harnessMeta = useCanvasStore((s) => s.harnessMeta);
  const bundleId = useHarnessSessionStore((s) => s.activeBundle?.manifest?.id);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  // The harness open in the editor is always in the list, selected, so an empty draft is not a
  // blank column; a saved one is simply marked.
  const inEditor = studioView === "editor";
  const currentSaved = inEditor && harnessMeta.id ? items.some((item) => item.id === harnessMeta.id) : false;
  const showCurrent = inEditor && !currentSaved;
  const origin = studioOrigin(harnessMeta.id, bundleId);

  return (
    <ListShell
      title={t("shell.studio.listTitle")}
      action={
        <div className="flex flex-col gap-0.5">
          <Button
            variant="ghost"
            size="md"
            icon={<Plus size={16} aria-hidden />}
            className="w-full justify-start"
            onClick={() => {
              newStudioHarness();
              setStudioView("editor");
            }}
          >
            {t("studio.ov.newHarness")}
          </Button>
          <p className="px-2 text-meta text-ink-dim">{t("studio.ov.blankHint")}</p>
        </div>
      }
    >
      {items.length === 0 && !showCurrent ? (
        <p className="px-2 py-3 text-body text-ink-mute">{t("shell.studio.listHint")}</p>
      ) : (
        <ul className="flex flex-col gap-px">
          {showCurrent && (
            <li>
              <ListRow selected title={harnessMeta.name} description={t(CURRENT_ORIGIN[origin])} onClick={() => {}} />
            </li>
          )}
          {items.map((item) => (
            <li key={item.id}>
              <ListRow
                title={item.name}
                selected={inEditor && item.id === harnessMeta.id}
                onClick={() => void openSavedHarness(item.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </ListShell>
  );
}

function ProvidersList() {
  const t = useT();
  const connections = useProviderStore((s) => s.connections);
  const selectedId = useProviderStore((s) => s.selectedId);
  const select = useProviderStore((s) => s.select);
  const loadState = useProviderStore((s) => s.loadState);
  return (
    <ListShell title={t("shell.providers.listTitle")}>
      <ConnectionList
        connections={connections ?? []}
        selectedId={selectedId}
        onSelect={select}
        offline={loadState === "offline"}
        loading={loadState === "loading"}
        hideHeader
      />
    </ListShell>
  );
}

function SettingsList() {
  const t = useT();
  const [path, setPath] = useState("/settings/general");
  useEffect(() => {
    const sync = () => setPath(currentPath());
    sync();
    window.addEventListener("oh-nav", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("oh-nav", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);
  return (
    <ListShell title={t("shell.settings.heading")}>
      <nav aria-label={t("shell.settings.heading")} className="flex flex-col gap-px">
        {SETTINGS.map((item) => (
          <ListRow
            key={item.path}
            title={t(item.label)}
            selected={path === item.path || (item.path === "/settings/general" && path === "/settings")}
            onClick={() => navigate(item.path)}
          />
        ))}
      </nav>
    </ListShell>
  );
}

function ForjaList() {
  const t = useT();
  const tab = useForjaNav((s) => s.tab);
  const setTab = useForjaNav((s) => s.setTab);
  return (
    <ListShell title={t("shell.forja.listTitle")}>
      <nav aria-label={t("shell.forja.listTitle")} className="flex flex-col gap-px">
        {FORJA.map((item) => (
          <ListRow key={item.id} title={t(item.label)} selected={tab === item.id} onClick={() => setTab(item.id)} />
        ))}
      </nav>
    </ListShell>
  );
}

function PluginsList() {
  const t = useT();
  return (
    <ListShell title={t("shell.plugins.heading")}>
      <p className="px-2 py-3 text-body text-ink-mute">{t("shell.plugins.body")}</p>
    </ListShell>
  );
}

/** The column beside the icon strip: sessions on Chats, the destination's own list everywhere else. */
export function DestinationList() {
  const section = useShellStore((s) => s.section);
  if (section === "studio") return <StudioList />;
  if (section === "providers") return <ProvidersList />;
  if (section === "settings") return <SettingsList />;
  if (section === "forja") return <ForjaList />;
  if (section === "plugins") return <PluginsList />;
  return null;
}
