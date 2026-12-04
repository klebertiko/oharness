/** Click a destination. Below 768px it lives in the sidebar drawer. */
export async function clickDestination(page, name) {
  const button = page.getByRole("button", { name, exact: true }).first();
  if (await button.isVisible().catch(() => false)) {
    await button.click();
    await leavePeek(page);
    return;
  }
  const show = page.getByRole("button", { name: /sidebar|barra lateral/i }).first();
  if (await show.isVisible().catch(() => false)) await show.click();
  await button.click();
  await leavePeek(page);
}

/** Move the pointer off the icon strip so the session list does not cover the center. */
export async function leavePeek(page) {
  const main = page.locator("#oh-main");
  const box = await main.boundingBox();
  if (!box || box.width < 16 || box.height < 16) return;
  // The strip keeps the peek open while it has focus; move focus into the center too.
  await main.focus();
  await page.mouse.move(box.x + box.width - 8, box.y + 8);
}
