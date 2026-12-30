import { expect, test } from "./fixtures.ts";
import { cellAt, desktopLeads, endLedTerminals, enter, watch, watchCopies } from "./scaled-view.ts";
import { enableCopyOnSelection } from "./terminal-settings.ts";

// A narrow browser window behind another, with a mouse: it watches a wider terminal and shows it scaled down (#5564).
test.use({ serviceWorkers: "block", deviceScaleFactor: 2, viewport: { width: 520, height: 760 } });
endLedTerminals();
test.beforeEach(async ({ page }) => {
  // A window in use leads the size; headless Chromium calls every page focused, so this one is told it is behind.
  await page.addInitScript(() => Object.defineProperty(Document.prototype, "hasFocus", { value: () => false }));
});

test("a link and a program that follows the mouse get the cell under the pointer (#5564)", async ({
  page,
  browser,
}) => {
  const { address, pc } = await desktopLeads(browser, "fit-mouse");
  try {
    await enter(pc, "clear; echo 'ROW first second third https://example.com/fit end'");
    const terminal = await watch(page, address);

    // The link is 23 cells from cell 23 on, and its underline lies under those.
    const link = await cellAt(terminal, "ROW first", 30);
    const mod = await page.evaluate(() => (navigator.platform.startsWith("Mac") ? "Meta" : "Control"));
    await page.keyboard.down(mod);
    await page.mouse.move(link.x, link.y);
    await expect(page.locator("[data-link-underline]")).toHaveCount(1);
    const line = await page.locator("[data-link-underline]").boundingBox();
    await page.keyboard.up(mod);
    expect(Math.abs((line?.x ?? 0) - (link.x - 7.5 * link.cell))).toBeLessThan(1);
    expect(Math.abs((line?.width ?? 0) - 23 * link.cell)).toBeLessThan(1);

    await enter(
      pc,
      "stty -icanon -echo min 1 time 0; printf '\\033[2J\\033[HMOUSE-%s\\033[?1003h\\033[?1006h\\r\\n' READY; cat -v",
    );
    const spot = await cellAt(terminal, "MOUSE-READY", 40);
    await page.mouse.move(spot.x, spot.y);
    await expect(terminal).toContainText(`^[[<35;41;${spot.row}M`, { timeout: 15_000 });
  } finally {
    await pc.context().close();
  }
});

test("a drag takes the characters it goes over in the scaled view (#5153)", async ({ page, browser }) => {
  const copied = await watchCopies(page);
  await page.goto("/");
  await enableCopyOnSelection(page);
  const { address, pc } = await desktopLeads(browser, "fit-drag");
  try {
    await enter(pc, "clear; echo 'ROW first second third fourth fifth sixth end'");
    const terminal = await watch(page, address);
    // From the left half of the "s" of "second", cell 10, to the right half of the "h" of "fourth", cell 28.
    const from = await cellAt(terminal, "ROW first", 9.7);
    const to = await cellAt(terminal, "ROW first", 28.3);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(copied).toBe("second third fourth");
  } finally {
    await pc.context().close();
  }
});
