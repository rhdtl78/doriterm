import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { type RelayLine, relayLine } from "./relay-line.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

// A line can fall silent while the browser reports a network and the socket stays open. The page gives it up after 45 s;
// until then only what a person typed shows it (#5149).
test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

/** KEY_LATE_MS: how long the page waits for any sign before it speaks. */
const SAID_AFTER_MS = 10_000;

let host: FakeRelayHost;
test.beforeEach(async () => {
  host = await startFakeRelayHost({ terminal: true });
});
test.afterEach(async () => host.stop());

async function openTerminal(page: Page): Promise<{ readonly wire: RelayLine; readonly terminal: Locator }> {
  const wire = relayLine();
  await host.route(page, wire.observer);
  await page.goto(await host.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click({ timeout: 30_000 });
  const terminal = page.locator("[data-terminal]").first();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.getByRole("textbox").focus();
  return { wire, terminal };
}

const noAnswer = (page: Page): Locator => page.getByRole("status").filter({ hasText: "No answer" });

test("a line that leaves a key without any sign for 10 s is said, Connected goes, and both end once it goes on", async ({
  page,
}) => {
  const { wire } = await openTerminal(page);
  const connected = page.locator("[data-connected]");
  await expect(connected).toBeVisible();
  wire.pause();
  await page.keyboard.type("echo silent");
  const typed = Date.now();
  await expect(noAnswer(page)).toBeVisible({ timeout: SAID_AFTER_MS + 5_000 });
  expect(Date.now() - typed).toBeGreaterThanOrEqual(SAID_AFTER_MS - 1_000);
  await expect(noAnswer(page)).toHaveAttribute(
    "title",
    "No answer for 10 seconds. What you typed may arrive late, or not at all.",
  );
  await expect(connected).toHaveCount(0);
  wire.goOn();
  await expect(noAnswer(page)).toHaveCount(0);
  await expect(connected).toBeVisible();
  // Too old by then: the host does not type it, and the page says so (#5286).
  await expect(page.locator("[data-held-input], [data-unsent-input]").filter({ visible: true }).first()).toBeVisible();
});

test("behind a silence of 10 s the terminal is held, and what is typed on goes once the line does", async ({
  page,
}) => {
  const { wire, terminal } = await openTerminal(page);
  await page.keyboard.type("echo one-$((40+1))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("one-41");
  wire.pause();
  await page.keyboard.type("echo lost-$((40+2))");
  await page.keyboard.press("Enter");
  const held = page.locator("[data-held-input]").filter({ visible: true }).first();
  await expect(held).toBeVisible({ timeout: SAID_AFTER_MS + 5_000 });
  await page.getByRole("button", { name: "Type on" }).first().click();
  await expect(held).toHaveCount(0);
  await page.keyboard.type("echo kept-$((40+3))");
  await page.keyboard.press("Enter");
  wire.goOn();
  await expect(terminal).toContainText("kept-43", { timeout: SAID_AFTER_MS });
  await expect(held).toHaveCount(0);
  await expect(terminal).not.toContainText("lost-42");
});

test("a slow line that answers is never called silent, with a large paste on its way and keys behind it", async ({
  page,
}) => {
  const { wire, terminal } = await openTerminal(page);
  await page.keyboard.type("stty raw -echo; echo ready-$((40+2)); cat > /dev/null");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready-42");
  await page.evaluate(() => {
    const seen: string[] = [];
    new MutationObserver(() => {
      for (const status of document.querySelectorAll('[role="status"]'))
        if (status.textContent?.includes("No answer") === true) seen.push(status.textContent);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
    Reflect.set(window, "__noAnswer", seen);
  });
  await terminal.getByRole("textbox").evaluate((field) => {
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", "x".repeat(5_000_000));
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  });
  // Longer than the page waits, in stalls that are each shorter: the line's pace is what is tested.
  const stalls = async (left: number): Promise<void> => {
    if (left === 0) return;
    wire.pause();
    await page.keyboard.press("k");
    await page.waitForTimeout(3_000);
    wire.goOn();
    await page.waitForTimeout(200);
    await stalls(left - 1);
  };
  await stalls(8);
  expect(await page.evaluate(() => Reflect.get(window, "__noAnswer"))).toEqual([]);
});
