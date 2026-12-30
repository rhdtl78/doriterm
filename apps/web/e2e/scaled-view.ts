// What the specs of a view that watches a wider terminal share: it shows that terminal's grid scaled down
// (pty-fit-scale.ts, #5564).
import type { Browser, Locator, Page } from "@playwright/test";
import { startIdleShell } from "./agents.ts";
import { sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { secondDevice } from "./second-device.ts";

const shells: string[] = [];

/** Ends the terminals of {@link desktopLeads} after each test of the file that calls this. */
export const endLedTerminals = (): void =>
  test.afterEach(() => {
    for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
  });
export const numbered = (from: number, to: number): string =>
  `i=${from}; while [ $i -le ${to} ]; do printf 'LINE-%03d of the output\\n' $i; i=$((i+1)); done`;

export async function enter(page: Page, line: string): Promise<void> {
  await page.keyboard.insertText(line);
  await page.keyboard.press("Enter");
}

/** A terminal a desktop leads the size of, holding LINE-001 to LINE-200, and what closes the desktop. */
export async function desktopLeads(browser: Browser, name: string, then = "") {
  const address = startIdleShell("host", name);
  shells.push(address);
  seedLayout([{ id: `tb-${name}`, root: [{ pane: "p1", terminal: address }] }]);
  const pc = await secondDevice(browser, { width: 1280, height: 800 });
  await pc.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
  const desk = pc.locator(`[data-terminal="${address}"]`).first();
  await expect(desk).toContainText("$", { timeout: 20_000 });
  await desk.getByRole("textbox").focus();
  await pc.evaluate(() => document.fonts.ready);
  await expect.poll(() => sizesAgree(address, desk), { timeout: 15_000 }).toBe("agree");
  await enter(pc, numbered(1, 200) + then);
  await expect(desk).toContainText("LINE-200", { timeout: 15_000 });
  return { address, pc };
}

export async function watch(viewer: Page, address: string): Promise<Locator> {
  await viewer.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
  const terminal = viewer.locator(`[data-terminal="${address}"]:visible`);
  await expect(terminal).toHaveAttribute("data-pty-fit-scale", /^0\./, { timeout: 20_000 });
  return terminal;
}

/** What the page last copied: the clipboard itself in Chromium; WebKit lets no test read it, so what was written to it. */
export async function watchCopies(page: Page): Promise<() => Promise<string>> {
  if (page.context().browser()?.browserType().name() === "chromium") {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    return () => page.evaluate(() => navigator.clipboard.readText());
  }
  await page.addInitScript(() => {
    navigator.clipboard.writeText = (text) => {
      document.documentElement.dataset["copied"] = text;
      return Promise.resolve();
    };
  });
  return () => page.evaluate(() => document.documentElement.dataset["copied"] ?? "");
}

/** The middle of the `col`-th cell of the last row that starts with `text`, as the scaled grid shows it. */
export const cellAt = async (terminal: Locator, text: string, col: number) => {
  await expect(terminal).toContainText(text, { timeout: 15_000 });
  return terminal.evaluate(
    (element, wanted) => {
      const rows = [...element.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row)")];
      const at = rows.findLastIndex((row) => row.textContent?.startsWith(wanted.text) === true);
      const box = rows[at]?.getBoundingClientRect();
      if (box === undefined) throw new Error("no such row");
      const cell =
        Number.parseFloat(element.style.getPropertyValue("--term-cell-width")) * Number(element.dataset["ptyFitScale"]);
      return {
        x: box.left + (wanted.col + 0.5) * cell,
        y: box.top + box.height / 2,
        row: at + 1,
        cell,
      };
    },
    { text, col },
  );
};
