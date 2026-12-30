// A new terminal can take a while to start, and on a phone it opens a screen of its own: not over the screen the person
// went to meanwhile (#4933).
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { PHONE } from "./phone-key-bar.ts";

endOwnTerminals();
test.use({ ...PHONE, serviceWorkers: "block" });

for (const went of [true, false]) {
  test(`a terminal that starts late ${went ? "leaves the screen the person went to" : "opens where the person waited for it"}`, async ({
    page,
  }) => {
    const link = await routeHcSocket(page);
    const writes = (): number => link.sent().filter((frame) => frame.includes('"method":"doc.set"')).length;
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Agents" })).toBeVisible({ timeout: 20_000 });
    const run = link.hold("terminal.run");
    await page.getByRole("button", { name: "New tab" }).first().tap();
    await expect.poll(() => link.sent().some((frame) => frame.includes('"method":"terminal.run"'))).toBe(true);
    const spaces = page.getByRole("heading", { level: 1, name: "Spaces" });
    if (went) {
      await page.getByRole("button", { name: "Spaces", exact: true }).tap();
      await expect(spaces).toBeVisible();
    }
    const before = writes();
    run();
    const opened = page.locator('[data-terminal][data-ready="true"]');
    if (went) {
      // The run's answer writes the terminal's tab; the screen, if it changed, changed with that.
      await expect.poll(() => writes(), { timeout: 15_000 }).toBeGreaterThan(before);
      await expect(spaces).toBeVisible();
      await expect(opened).toHaveCount(0);
    } else await expect(opened).toBeVisible({ timeout: 15_000 });
  });
}
