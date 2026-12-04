/**
 * Mutation check for the Studio screen's one-primary and Portuguese-copy contracts. Each mutant puts
 * back one defect an independent review found (a second primary, a header that repeats the empty
 * card, a footer over an empty canvas, a composer that cannot send offline, English left in a
 * proposal); the Studio tests must fail for every one of them. Runs in a temp copy of src/, so the
 * working tree is never touched.
 *
 *   node scripts/mutate-studio-stage.mjs
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// The tests read the engine's frozen examples from ../backend, so the copy keeps that layout.
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "oharness-studio-mutation-")));
const sandbox = join(root, "frontend");
mkdirSync(sandbox);
cpSync(join(frontend, "..", "backend", "studio_nilo"), join(root, "backend", "studio_nilo"), { recursive: true });
cpSync(join(frontend, "src"), join(sandbox, "src"), { recursive: true });
for (const file of ["package.json", "tsconfig.json", "vitest.config.ts"]) cpSync(join(frontend, file), join(sandbox, file));
symlinkSync(join(frontend, "node_modules"), join(sandbox, "node_modules"), process.platform === "win32" ? "junction" : "dir");

const tests = ["src/components/studio", "src/components/studio-nilo", "src/components/toolbar", "src/components/shell/DestinationList.test.tsx", "src/components/shell/shell.i18n.test.tsx", "src/lib/studioNilo"];
const mutants = [
  ["header asks Nilo again on an empty canvas", "src/components/studio/StudioActionsBar.tsx", "{hasBlocks && (\n          <Button onClick={openStudioNilo}", "{true && (\n          <Button onClick={openStudioNilo}"],
  ["Save becomes a primary again", "src/components/studio/StudioActionsBar.tsx", "<Button onClick={() => void run(saveHarnessNow", '<Button variant="primary" onClick={() => void run(saveHarnessNow'],
  ["Run stays primary with nothing to run", "src/components/toolbar/Toolbar.tsx", 'variant={runnable ? "primary" : "secondary"}', 'variant="primary"'],
  ["the mode switch shows with nothing to run", "src/components/toolbar/Toolbar.tsx", "{runnable && (\n          <>", "{true && (\n          <>"],
  ["the file footer covers an empty canvas", "src/components/studio/ValidateDock.tsx", "const idle = nodes.length === 0 && !(fresh && message);", "const idle = false;"],
  ["the list forgets the open draft", "src/components/shell/DestinationList.tsx", "const showCurrent = inEditor && !currentSaved;", "const showCurrent = false;"],
  ["Start blank turns teal in the list again", "src/components/shell/DestinationList.tsx", '<Button\n            variant="ghost"\n            size="md"', '<Button\n            variant="primary"\n            size="md"'],
  ["the offline switch no longer makes Send the primary", "src/components/studio-nilo/StudioNiloPanel.tsx", "const canSend = Boolean(provider) || offline;", "const canSend = Boolean(provider);"],
  ["Send can go out with no connection and no offline switch", "src/components/studio-nilo/StudioNiloPanel.tsx", "disabled={blocked || !canSend || draft.trim() === \"\"}", "disabled={blocked || draft.trim() === \"\"}"],
  ["Connect names a provider again", "src/components/studio-nilo/ProviderLine.tsx", "{t(\"nilo.connectAction\")}", "{t(\"nilo.connectAction\")} Anthropic"],
  ["the empty card asks Nilo again beside the open panel", "src/components/studio/EmptyCanvasCard.tsx", "{!niloPanelOpen && (", "{true && ("],
  ["Send looks like a primary while it waits for a connection", "src/components/studio-nilo/StudioNiloPanel.tsx", "variant={canSend ? \"primary\" : \"secondary\"}", "variant=\"primary\""],
  ["Connect stays a plain button when it is the only way forward", "src/components/studio-nilo/ProviderLine.tsx", "variant={offline ? \"secondary\" : \"primary\"}", "variant=\"secondary\""],
  ["the stage button greys out on an empty field", "src/components/studio/StudioOverview.tsx", "disabled={drafting || isRunning || loading}", "disabled={!canDraft}"],
  ["the stage helper text fades back to the muted ink", "src/components/studio/StudioOverview.tsx", "<span className=\"t-meta text-ink-dim\">{t(\"studio.ov.ideas\")}", "<span className=\"t-meta text-ink-mute\">{t(\"studio.ov.ideas\")}"],
  ["the run controls get their own bar again", "src/components/studio/StudioActionsBar.tsx", "<Toolbar inline", "<Toolbar"],
  ["Start blank turns teal again", "src/components/studio/StudioOverview.tsx", "variant={STUDIO_NILO_ENABLED ? \"ghost\" : \"primary\"}", "variant=\"primary\""],
  ["the start with Nilo uses another verb", "src/i18n/messages.pt-BR.ts", "\"studio.ov.draftWithNilo\": \"Pedir ao Nilo\"", "\"studio.ov.draftWithNilo\": \"Montar com o Nilo\""],
  ["undo and redo show dead on an empty canvas", "src/components/toolbar/Toolbar.tsx", "const showHistory = runnable || undoable || redoable;", "const showHistory = true;"],
  ["Run gives no reason on an empty canvas", "src/components/toolbar/Toolbar.tsx", "{!runnable && !isRunning && <span", "{false && <span"],
  ["the first destination is English again", "src/i18n/messages.pt-BR.ts", "\"shell.rail.chats\": \"Conversas\"", "\"shell.rail.chats\": \"Chats\""],
  ["the composer asks for the change again", "src/i18n/messages.pt-BR.ts", "\"nilo.composerPlaceholder\": \"Descreva o que este harness deve fazer…\"", "\"nilo.composerPlaceholder\": \"Descreva a mudança…\""],
  ["the stage shows .ohm again", "src/i18n/messages.pt-BR.ts", "\"studio.ov.openOhm\": \"Abrir arquivo\"", "\"studio.ov.openOhm\": \"Abrir arquivo .ohm\""],
  ["a refusal comes back in English", "src/lib/studioNilo/ops.ts", 'tr("nilo.val.selfLoop", { label: src.label })', "`" + "$" + "{src.label} cannot connect to itself`"],
  ["a proposal line comes back in English", "src/lib/studioNilo/ops.ts", 'tr("nilo.line.node", { type: typeLabel(op.type), label: op.label.trim() })', "`" + "$" + "{op.type} \"" + "$" + "{op.label.trim()}\"`"],
];

const run = () =>
  spawnSync(process.execPath, [join(frontend, "node_modules/vitest/vitest.mjs"), "run", ...tests], { cwd: sandbox, encoding: "utf8" });

let survived = 0;
try {
  const baseline = run();
  if (baseline.status !== 0) throw new Error(`baseline fails before any mutation:\n${baseline.stdout}${baseline.stderr}`);
  for (const [name, file, from, to] of mutants) {
    const path = join(sandbox, file);
    const original = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    if (!original.includes(from)) throw new Error(`${name}: the code to mutate is gone from ${file}; update this script`);
    writeFileSync(path, original.replace(from, to));
    const result = run();
    writeFileSync(path, original);
    const killed = result.status !== 0;
    if (!killed) survived += 1;
    console.log(`${killed ? "KILLED  " : "SURVIVED"} ${name}`);
  }
} finally {
  // Drop the node_modules link first: a recursive delete must never walk into the real install.
  unlinkSync(join(sandbox, "node_modules"));
  rmSync(root, { recursive: true, force: true });
}
if (survived) {
  console.error(`${survived} of ${mutants.length} mutants survived`);
  process.exit(1);
}
console.log(`PASS ${mutants.length} of ${mutants.length} mutants killed`);