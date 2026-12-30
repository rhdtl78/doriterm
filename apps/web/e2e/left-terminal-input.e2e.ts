import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { E2E_HOST_ENV } from "./config.ts";
import { expect, test } from "./fixtures.ts";
import { fakeSoftKeyboard, PHONE } from "./phone-key-bar.ts";
import { type RelayLine, relayLine } from "./relay-line.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";
import { hide } from "./resume-probe.ts";
import { readSavedEnv } from "./saved-env.ts";

// "Paste, back to the list, lock the phone": the paste may be lost after its terminal has left the screen. The person is
// told in that terminal when they open it again (#5183).
test.use({ ...PHONE, serviceWorkers: "block" });
test.setTimeout(120_000);

let host: FakeRelayHost | undefined;
test.beforeEach(async () => {
  host = await startFakeRelayHost({ terminal: true });
});
test.afterEach(async () => {
  await host?.stop();
  host = undefined;
});

const terminal = (page: Page): Locator => page.locator("[data-terminal]:visible").first();
async function openShell(page: Page): Promise<void> {
  const listed = page.getByRole("button", { name: /existing/ }).first();
  await expect(terminal(page).or(listed).first()).toBeVisible({ timeout: 60_000 });
  if (!(await terminal(page).isVisible())) await listed.click();
  await expect(terminal(page)).toContainText("$", { timeout: 30_000 });
}
async function openPaired(page: Page): Promise<RelayLine> {
  if (host === undefined) throw new Error("no host");
  const wire = relayLine();
  await fakeSoftKeyboard(page);
  await host.route(page, wire.observer);
  await page.goto(await host.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click({ timeout: 30_000 });
  await openShell(page);
  return wire;
}
const paste = (page: Page): Promise<void> =>
  terminal(page)
    .getByRole("textbox")
    .evaluate((field) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", "echo pasted-$((40+2))");
      field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
    });
const held = (page: Page): Locator => page.locator("[data-held-input]:visible");
/** Back to the list: the terminal's view is gone from the page. */
async function leave(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Back to / }).tap();
  await expect(page.locator("[data-terminal]")).toHaveCount(0);
}
/**
 * Leaves the terminal and opens it again: the core works in order, so as the new view shows its screen, all that was typed
 * before has its answer, and the old view's stream is closed.
 */
async function allAnswered(page: Page): Promise<void> {
  await leave(page);
  await openShell(page);
}
const show = (page: Page): Promise<void> =>
  page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });

for (const lost of [true, false])
  test(
    lost
      ? "a paste lost after its terminal was left is told when it is opened again"
      : "a paste that arrived before the phone was locked is not doubted",
    async ({ page }) => {
      const wire = await openPaired(page);
      if (lost) wire.silence();
      await paste(page);
      if (!lost) await expect(terminal(page)).toContainText("echo pasted-");
      if (!lost) await allAnswered(page);
      await leave(page);
      await hide(page);
      const forgotten = wire.forget();
      // Locked for a while: what follows comes from the wake.
      await page.waitForTimeout(3_000);
      await show(page);
      await forgotten;
      await openShell(page);
      if (!lost) {
        await terminal(page).getByRole("textbox").focus();
        await page.keyboard.type("-goes-on");
        await expect(terminal(page)).toContainText("-goes-on", { timeout: 30_000 });
        return expect(held(page)).toHaveCount(0);
      }
      await expect(held(page)).toContainText("Typed input may not have arrived", { timeout: 30_000 });
      await expect(terminal(page)).not.toContainText("pasted-");
    },
  );

test("a paste for a program that was replaced after its terminal was left is told when it is opened again", async ({
  page,
}) => {
  const folder = mkdtempSync(join(tmpdir(), "left-"));
  try {
    const wire = await openPaired(page);
    const address = (await terminal(page).getAttribute("data-terminal")) ?? "";
    // The test's own hc asks this terminal's core, by the shell's environment.
    const saved = join(folder, "env");
    await terminal(page).getByRole("textbox").focus();
    await page.keyboard.type(`env > ${saved}.part; mv ${saved}.part ${saved}`);
    await page.keyboard.press("Enter");
    await expect.poll(() => existsSync(saved)).toBe(true);
    const env = Object.fromEntries(
      readFileSync(saved, "utf8")
        .split("\n")
        .filter((line) => line.startsWith("HC_"))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    const { hc } = readSavedEnv(E2E_HOST_ENV);
    const ask = (...args: string[]): string =>
      execFileSync(hc, args, { env: { ...process.env, ...env }, encoding: "utf8" });
    const pid = (): number | null => (JSON.parse(ask("get", address, "--json")) as { pid?: number | null }).pid ?? null;
    ask("keep", address);
    const old = pid();
    if (old === null) throw new Error(`${address} has no program`);
    await allAnswered(page);
    wire.silence();
    await paste(page);
    await leave(page);
    process.kill(old, "SIGKILL");
    await expect.poll(() => pid() ?? old, { timeout: 20_000 }).not.toBe(old);
    // The session is carried on with the terminal still left.
    const carriedOn = wire.carriedOn();
    wire.back();
    await carriedOn;
    // The list no longer names a shell that was replaced; the way forward leads to the same terminal.
    await page.goForward();
    await expect(terminal(page)).toContainText("$", { timeout: 30_000 });
    await expect(held(page)).toContainText("Typed input may not have arrived", { timeout: 30_000 });
    await expect(terminal(page)).not.toContainText("pasted-");
  } finally {
    rmSync(folder, { recursive: true });
  }
});
