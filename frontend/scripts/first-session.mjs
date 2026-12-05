/**
 * The first session keeps the run settings (harness, provider, mode, extras)
 * behind one control so the opening screen has a single path. Scripts that
 * need those controls open them first; a no-op when the control is absent or
 * already open.
 */
export async function openRunSettings(page) {
  const toggle = page.getByRole("button", { name: /^(Run settings|Ajustes da execução)$/ });
  await toggle.waitFor({ timeout: 4000 }).catch(() => undefined);
  if ((await toggle.count()) > 0 && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}