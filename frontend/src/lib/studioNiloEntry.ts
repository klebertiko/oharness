import { newStudioHarness } from "@/lib/studio";
import { flushAutosave } from "@/lib/studioDocuments";
import { useStudioNiloStore } from "@/store/studioNiloStore";

/**
 * The Studio overview's single hand-off into the Nilo.
 *
 * The overview's describe box (shown only when `STUDIO_NILO_ENABLED` in lib/features.ts)
 * calls `startStudioNiloFromOverview(prompt)` with the trimmed description and nothing
 * else. This is the only overview-to-editor transition, so autosave, canvas reset,
 * panel opening, and the initial request cannot drift into separate UI paths.
 *
 * Contract (plan: docs/superpowers/plans/2026-10-04-studio-nilo.md § S3):
 *   1. `await flushAutosave()` so the current document is saved first.
 *   2. Start an empty harness (`newStudioHarness()`), which opens the editor.
 *   3. `useStudioNiloStore.getState().openStudioNilo()` and `send(prompt)`.
 *   Resolve once the editor is open; reject with a person-readable `Error.message`
 *   when Nilo cannot start (the overview renders that message as an alert).
 */

export async function startStudioNiloFromOverview(prompt: string): Promise<void> {
  const description = prompt.trim();
  if (!description) throw new Error("Describe the harness first.");
  await flushAutosave();
  newStudioHarness();
  const studioNilo = useStudioNiloStore.getState();
  studioNilo.openStudioNilo();
  void studioNilo.send(description);
}
