"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Input, KbdChord, Segmented } from "@/components/ui";
import { useI18n, useLocaleStore } from "@/i18n/store";
import type { MessageKey } from "@/i18n/messages.en";
import { LOCALES, LOCALE_NAME, type Locale } from "@/i18n/locale";
import { applyTheme, storedTheme, type Theme } from "@/lib/theme";
import { READING_WIDTH } from "@/components/shell/frame";
import { hrefFor, navigate, SETTINGS_SECTION_LIST, type SettingsSection } from "@/components/shell/routes";
import { useShellStore } from "@/components/shell/shellStore";
import { apiUrl } from "@/lib/apiBase";
import type { Command } from "@/components/shell/commands";
import { chordCaps, useIsMac } from "@/components/shell/keys";
import { defaultDataDirLabel, detectOsFamily } from "./dataDirLabel";

const SECTION_TITLE: Record<SettingsSection, MessageKey> = {
  general: "settings.section.general",
  permissions: "settings.section.permissions",
  shortcuts: "settings.section.shortcuts",
  providers: "settings.section.providers",
  plugins: "settings.section.plugins",
  data: "settings.section.data",
  advanced: "settings.section.advanced",
};

type CatalogRow = {
  section: SettingsSection;
  id: string;
  titleKey: MessageKey;
  keywordsKey: MessageKey;
};

const CATALOG: CatalogRow[] = [
  { section: "general", id: "theme", titleKey: "settings.general.theme", keywordsKey: "settings.kw.theme" },
  { section: "general", id: "language", titleKey: "settings.general.language", keywordsKey: "settings.kw.language" },
  { section: "permissions", id: "permissions", titleKey: "settings.section.permissions", keywordsKey: "settings.kw.permissions" },
  { section: "shortcuts", id: "shortcuts", titleKey: "settings.section.shortcuts", keywordsKey: "settings.kw.shortcuts" },
  { section: "providers", id: "providers", titleKey: "settings.section.providers", keywordsKey: "settings.kw.providers" },
  { section: "plugins", id: "plugins", titleKey: "settings.section.plugins", keywordsKey: "settings.kw.plugins" },
  { section: "data", id: "data", titleKey: "settings.data.path", keywordsKey: "settings.kw.data" },
  { section: "advanced", id: "advanced", titleKey: "settings.section.advanced", keywordsKey: "settings.kw.advanced" },
];

export function SettingsScreen({ section, commands }: { section: SettingsSection; commands: Command[] }) {
  const { t } = useI18n();
  const safe: SettingsSection = SETTINGS_SECTION_LIST.includes(section as SettingsSection) ? (section as SettingsSection) : "general";
  const [query, setQuery] = useState("");

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return CATALOG.filter((row) => {
      const hay = `${t(SECTION_TITLE[row.section])} ${t(row.titleKey)} ${t(row.keywordsKey)}`.toLowerCase();
      return hay.includes(q);
    });
  }, [query, t]);

  const go = (next: SettingsSection) => navigate(hrefFor({ dest: "settings", section: next }));

  return (
    <div className="mx-auto flex h-full min-h-0 w-full flex-col gap-6 p-6" style={{ maxWidth: READING_WIDTH }}>
      <header className="flex flex-col gap-3">
        <h1 className="t-title text-ink">{t("shell.settings.heading")}</h1>
        <Input
          type="search"
          compact
          label={t("settings.search.label")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("settings.search.placeholder")}
        />
      </header>

      {query.trim() ? (
        <div className="flex flex-col gap-3">
          <h2 className="t-heading text-ink">{t("settings.search.results")}</h2>
          {hits.length === 0 ? (
            <p className="text-body text-ink-mute">{t("settings.search.empty")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {hits.map((row) => (
                <li key={`${row.section}:${row.id}`}>
                  <Button
                    variant="ghost"
                    className="h-auto w-full justify-start gap-3 px-2 py-2 text-left"
                    onClick={() => {
                      setQuery("");
                      go(row.section);
                    }}
                  >
                    <span className="text-meta text-ink-mute">{t(SECTION_TITLE[row.section])}</span>
                    <span className="text-body text-ink">{t(row.titleKey)}</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          <nav aria-label={t("settings.nav")} className="flex flex-wrap gap-1 border-b border-line">
            {SETTINGS_SECTION_LIST.map((id) => {
              const on = id === safe;
              return (
                <a
                  key={id}
                  href={hrefFor({ dest: "settings", section: id })}
                  aria-current={on ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    go(id);
                  }}
                  className={
                    on
                      ? "h-control-md border-b-2 border-ink px-3 text-body font-medium text-ink"
                      : "h-control-md border-b-2 border-transparent px-3 text-body text-ink-mute hover:text-ink"
                  }
                >
                  {t(SECTION_TITLE[id])}
                </a>
              );
            })}
          </nav>
          <section className="flex min-h-0 flex-1 flex-col gap-6 overflow-auto" aria-labelledby="settings-section-title">
            <h2 id="settings-section-title" className="t-heading text-ink">
              {t(SECTION_TITLE[safe])}
            </h2>
            {safe === "general" ? <GeneralSection /> : null}
            {safe === "permissions" ? <p className="text-body text-ink">{t("settings.permissions.intro")}</p> : null}
            {safe === "shortcuts" ? <ShortcutsSection commands={commands} /> : null}
            {safe === "providers" ? (
              <LinkSection intro={t("settings.providers.intro")} action={t("settings.providers.open")} dest="providers" />
            ) : null}
            {safe === "plugins" ? (
              <LinkSection intro={t("settings.plugins.intro")} action={t("settings.plugins.open")} dest="plugins" />
            ) : null}
            {safe === "data" ? <DataSection /> : null}
            {safe === "advanced" ? <AdvancedSection /> : null}
          </section>
        </>
      )}
    </div>
  );
}

function GeneralSection() {
  const { t } = useI18n();
  const locale = useLocaleStore((s) => s.locale);
  const setLocale = useLocaleStore((s) => s.setLocale);
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    setTheme(storedTheme());
  }, []);

  const chooseTheme = (next: Theme) => {
    applyTheme(next);
    setTheme(next);
  };

  return (
    <div className="flex flex-col gap-8">
      <p className="text-body text-ink-mute">{t("settings.general.intro")}</p>
      <div className="flex flex-col gap-3">
        <h3 className="text-title font-medium text-ink">{t("settings.general.theme")}</h3>
        <Segmented
          label={t("settings.general.theme")}
          value={theme}
          onChange={chooseTheme}
          options={[
            { value: "light", label: t("settings.general.theme.light") },
            { value: "dark", label: t("settings.general.theme.dark") },
            { value: "system", label: t("settings.general.theme.system") },
          ]}
        />
      </div>
      <div className="flex flex-col gap-3">
        <h3 className="text-title font-medium text-ink">{t("settings.general.language")}</h3>
        <Segmented
          label={t("settings.general.language")}
          value={locale}
          onChange={(next) => setLocale(next as Locale)}
          options={LOCALES.map((id) => ({ value: id, label: LOCALE_NAME[id] }))}
        />
      </div>
    </div>
  );
}

function ShortcutsSection({ commands }: { commands: Command[] }) {
  const { t } = useI18n();
  const mac = useIsMac();
  const rows = commands.filter((command) => command.chord || command.defaultChord);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-ink-mute">{t("settings.shortcuts.intro")}</p>
      <Button variant="secondary" onClick={() => useShellStore.getState().setKeymapOpen(true)}>
        {t("settings.shortcuts.openSheet")}
      </Button>
      {rows.length === 0 ? (
        <p className="text-body text-ink-mute">{t("settings.shortcuts.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((command) => (
            <li key={command.id} className="flex items-center justify-between gap-3 border-b border-line py-2">
              <span className="text-body text-ink">{command.label}</span>
              {command.chord || command.defaultChord ? (
                <KbdChord caps={chordCaps(command.chord || command.defaultChord || "", mac)} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function LinkSection({ intro, action, dest }: { intro: string; action: string; dest: "providers" | "plugins" }) {
  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-body text-ink">{intro}</p>
      <Button variant="secondary" onClick={() => useShellStore.getState().setSection(dest)}>
        {action}
      </Button>
    </div>
  );
}

function DataSection() {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const path = useMemo(() => {
    if (typeof navigator === "undefined") return defaultDataDirLabel("linux");
    const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
    const platform = uaData?.platform ?? navigator.platform;
    return defaultDataDirLabel(detectOsFamily(navigator.userAgent, platform));
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-body text-ink">{t("settings.data.intro")}</p>
      <div className="flex flex-col gap-1">
        <h3 className="text-title font-medium text-ink">{t("settings.data.path")}</h3>
        <code className="t-code text-ink">{path}</code>
      </div>
      <p className="text-body text-ink-mute">{t("settings.data.override")}</p>
      <Button variant="secondary" onClick={() => void copy()}>
        {copied ? t("settings.data.copied") : t("settings.data.copy")}
      </Button>
    </div>
  );
}

type EngineState = "checking" | "ok" | "down";

function AdvancedSection() {
  const { t } = useI18n();
  const [engine, setEngine] = useState<EngineState>("checking");
  const [version, setVersion] = useState<string | null>(null);
  const [os, setOs] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setEngine("checking");
    try {
      const health = await fetch(apiUrl("/health"));
      setEngine(health.ok ? "ok" : "down");
    } catch {
      setEngine("down");
    }
    try {
      const res = await fetch(apiUrl("/providers/diagnostics"));
      if (!res.ok) return;
      const body = (await res.json()) as { app?: { version?: string; os?: string } };
      setVersion(body.app?.version || null);
      setOs(body.app?.os || null);
    } catch {
      /* version stays unavailable when the engine does not answer this route */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const diagnostic = [
    `version=${version ?? "unavailable"}`,
    `os=${os ?? "unavailable"}`,
    `engine=${engine}`,
  ].join("\n");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(diagnostic);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const engineLabel =
    engine === "ok" ? t("settings.advanced.engine.ok") : engine === "down" ? t("settings.advanced.engine.down") : t("settings.advanced.engine.checking");

  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-body text-ink-mute">{t("settings.advanced.intro")}</p>
      <dl className="flex flex-col gap-3">
        <div>
          <dt className="text-title font-medium text-ink">{t("settings.advanced.version")}</dt>
          <dd className="text-body text-ink">{version ?? t("settings.advanced.unknown")}</dd>
        </div>
        <div>
          <dt className="text-title font-medium text-ink">{t("settings.advanced.os")}</dt>
          <dd className="text-body text-ink">{os ?? t("settings.advanced.unknown")}</dd>
        </div>
        <div>
          <dt className="text-title font-medium text-ink">{t("settings.advanced.engine")}</dt>
          <dd className="text-body text-ink">{engineLabel}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => void copy()}>
          {copied ? t("settings.data.copied") : t("settings.advanced.copy")}
        </Button>
        <Button variant="ghost" onClick={() => void load()}>
          {t("settings.advanced.retry")}
        </Button>
      </div>
    </div>
  );
}
