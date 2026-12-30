import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { importConfig } from "./ghostty-config.ts";
import { hcOn } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { pressShortcut } from "./platform-keys.ts";
import { drawWithWebgl } from "./preedit-ink.ts";
import { enableCopyOnSelection } from "./terminal-settings.ts";

// #5153: the view holds what a plain drag selects, not the browser. What the browser did on the way has to stay: these
// are the presses, releases and edges around a drag. terminal-select-while-moving.e2e.ts drags beside moving output.
endOwnTerminals();
test.use({ serviceWorkers: "block", viewport: { width: 1200, height: 700 } });

/** A terminal whose screen shows what `output` prints, with every copy recorded. */
async function printed(page: Page, output: string, last: string, webgl = false) {
  await page.addInitScript(() => {
    const copies: string[] = [];
    Reflect.set(window, "copies", copies);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => copies.at(-1) ?? "", writeText: async (text: string) => void copies.push(text) },
    });
  });
  if (webgl) await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`clear; stty -echo; ${output}; cat >/dev/null`);
  await page.keyboard.press("Enter");
  // The typed command holds `last` too: only once `clear` has taken it away is what stands there the output.
  await expect
    .poll(
      async () => {
        const rows = await terminal.locator(".term-row").allTextContents();
        return rows.some((row) => row.includes(last)) && !rows.some((row) => row.includes("stty -echo"));
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return { terminal, copied: () => page.evaluate(() => Reflect.get(window, "copies") as string[]) };
}

/** The point `cells` cells into the line that starts with `text`, once it is drawn: the typed command holds it too. */
async function on(terminal: Locator, text: string, cells: number): Promise<{ x: number; y: number }> {
  await expect
    .poll(async () => (await terminal.locator(".term-row").allTextContents()).some((line) => line.startsWith(text)))
    .toBe(true);
  return terminal.evaluate(
    (element, at) => {
      const row = [...element.querySelectorAll(".term-row")].find((each) => each.textContent?.startsWith(at.text));
      if (row === undefined) throw new Error(`no line starts with ${at.text}`);
      const box = row.getBoundingClientRect();
      const cell = parseFloat(getComputedStyle(row).getPropertyValue("--term-cell-width"));
      return { x: box.left + at.cells * cell, y: box.top + box.height / 2 };
    },
    { text, cells },
  );
}
type Point = { readonly x: number; readonly y: number };
async function drag(page: Page, from: Point, to: Point): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}
const cells = (terminal: Locator): Locator => terminal.locator(".term-selection-cells > div");
const lines = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, index) => `line-${from + index}-`);
/** Turns the wheel by `rows` rows, up into history or, below zero, back down. */
async function wheel(page: Page, terminal: Locator, rows: number): Promise<void> {
  const top = await terminal.evaluate((element) => element.scrollTop);
  const row = (await terminal.locator(".term-row").first().boundingBox())?.height ?? 0;
  await page.mouse.wheel(0, -rows * row);
  await expect
    .poll(async () => Math.abs(top - rows * row - (await terminal.evaluate((element) => element.scrollTop))))
    .toBeLessThan(2 * row);
}
const THREE = "printf 'first one\\nsecond two\\n\\nfourth four\\n'";

test("a drag that starts on blank cells, beside a line or under the last one, takes the text it reaches", async ({
  page,
}) => {
  const { terminal, copied } = await printed(page, THREE, "fourth four");
  await enableCopyOnSelection(page);
  await drag(page, await on(terminal, "first one", 40), await on(terminal, "second two", 6.1));
  await expect.poll(async () => (await copied()).at(-1)?.trim()).toBe("second");
  const last = await on(terminal, "fourth four", 30);
  await drag(page, { x: last.x, y: last.y + 120 }, await on(terminal, "fourth four", 7.1));
  await expect.poll(async () => (await copied()).at(-1)).toBe("four");
});

test("a plain click ends the selection, gives the terminal the keyboard and copies nothing", async ({ page }) => {
  const { terminal, copied } = await printed(page, THREE, "fourth four");
  await enableCopyOnSelection(page);
  await drag(page, await on(terminal, "first one", 0.1), await on(terminal, "first one", 4.9));
  await expect.poll(copied).toEqual(["first"]);
  await expect(cells(terminal)).toHaveCount(1);
  await page.getByRole("button", { name: "Command palette" }).focus();
  const at = await on(terminal, "second two", 3);
  await page.mouse.click(at.x, at.y);
  await expect(cells(terminal)).toHaveCount(0);
  await expect(terminal.getByRole("textbox")).toBeFocused();
  expect(await copied()).toEqual(["first"]);
});

test("a drag begun while the keyboard is elsewhere selects, and gives the terminal the keyboard", async ({ page }) => {
  const { terminal } = await printed(page, THREE, "fourth four");
  await page.getByRole("button", { name: "Command palette" }).focus();
  // Not the first line: the focused button's tooltip lies over it.
  await drag(page, await on(terminal, "fourth four", 0.1), await on(terminal, "fourth four", 4.9));
  await expect(terminal.getByRole("textbox")).toBeFocused();
  await expect(cells(terminal)).toHaveCount(1);
  // The keyboard came WITH a caret, or a Korean input method on a Mac would commit each jamo (#953).
  expect(await page.evaluate(() => [getSelection()?.rangeCount, getSelection()?.isCollapsed])).toEqual([1, true]);
});

test("a drag over a link selects its text and opens nothing", async ({ page }) => {
  await page.addInitScript(() => {
    const opened: unknown[] = [];
    Reflect.set(window, "opened", opened);
    window.open = (url) => (opened.push(url), null);
  });
  const { terminal, copied } = await printed(
    page,
    "printf 'see https://example.com/a now\\nor \\033]8;;https://example.com/b\\007that page\\033]8;;\\007 then\\n'",
    "that page",
  );
  await enableCopyOnSelection(page);
  await drag(page, await on(terminal, "see", 4.1), await on(terminal, "see", 24.9));
  await expect.poll(async () => (await copied()).at(-1)).toBe("https://example.com/a");
  await drag(page, await on(terminal, "or", 3.1), await on(terminal, "or", 11.9));
  await expect.poll(async () => (await copied()).at(-1)).toBe("that page");
  expect(await page.evaluate(() => Reflect.get(window, "opened"))).toEqual([]);
  expect(page.context().pages()).toHaveLength(1);
});

test("a drag with Ctrl or Cmd selects as a plain one does, and with it a click on a link still opens it", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const opened: unknown[] = [];
    Reflect.set(window, "opened", opened);
    window.open = (url) => (opened.push(url), null);
  });
  const { terminal, copied } = await printed(page, "printf 'first one\nsee https://example.com/a now\n'", "see https");
  await enableCopyOnSelection(page);
  await page.keyboard.down("ControlOrMeta");
  await drag(page, await on(terminal, "first one", 0.1), await on(terminal, "see", 2.9));
  await expect.poll(copied).toEqual(["first one\nsee"]);
  expect(await page.evaluate(() => Reflect.get(window, "opened"))).toEqual([]);
  const link = await on(terminal, "see", 10);
  await page.mouse.click(link.x, link.y);
  await page.keyboard.up("ControlOrMeta");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "opened"))).toEqual(["https://example.com/a"]);
  expect(await copied()).toHaveLength(1);
  await expect(terminal.getByRole("textbox")).toBeFocused();
});

test("a click while a Korean syllable is half typed leaves it open: finished, it reaches the program once", async ({
  page,
}) => {
  // The program prints each byte as it comes, and nothing else does.
  const { terminal } = await printed(page, "printf 'ready\n'; stty -icanon min 1 time 0; cat", "ready");
  const field = terminal.getByRole("textbox");
  const cdp = await page.context().newCDPSession(page);
  const compose = (text: string) => cdp.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 });
  const at = await on(terminal, "ready", 3);
  await compose("\uAC00");
  await page.mouse.click(at.x, at.y);
  await expect(field).toHaveValue("\uAC00");
  await compose("\uAC01");
  await cdp.send("Input.insertText", { text: "\uAC01" });
  await page.keyboard.type("end");
  const line = terminal.locator(".term-row").filter({ hasText: "end" });
  await expect(line).toHaveText(/^\uAC01end\s*$/);
});

test("after Select all, a drag selects only what it went over", async ({ page }) => {
  const { terminal, copied } = await printed(page, THREE, "fourth four");
  await pressShortcut(page, "terminal.select_all");
  await expect.poll(() => cells(terminal).count()).toBeGreaterThan(1);
  await drag(page, await on(terminal, "second two", 7.1), await on(terminal, "second two", 9.9));
  await expect(cells(terminal)).toHaveCount(1);
  await pressShortcut(page, "terminal.copy");
  await expect.poll(async () => (await copied()).at(-1)).toBe("two");
});

for (const renderer of ["dom", "webgl"] as const) {
  test(`${renderer}: a drag past the top edge scrolls into history for as long as it is there, and copies every line on the way`, async ({
    page,
  }) => {
    const { terminal, copied } = await printed(
      page,
      "for i in $(seq 1 400); do echo line-$i-; done",
      "line-400-",
      renderer === "webgl",
    );
    await enableCopyOnSelection(page);
    const from = await on(terminal, "line-395-", 8.9);
    const top = await terminal.evaluate((element) => element.getBoundingClientRect().top);
    const position = (): Promise<number> => terminal.evaluate((element) => element.scrollTop);
    const start = await position();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, top - 20, { steps: 4 });
    // Far past the rows that were drawn when the drag began.
    await expect.poll(async () => start - (await position()), { timeout: 20_000 }).toBeGreaterThan(2_500);
    await page.mouse.up();
    await expect.poll(async () => (await copied()).length).toBe(1);
    const rested = await position();
    const taken = ((await copied())[0] ?? "").split("\n");
    const numbers = taken.map((line) => Number(/^(?:line-)?(\d+)-$/.exec(line)?.[1]));
    // The first line is cut where the pointer was.
    const [, second = 0] = numbers;
    expect(numbers.slice(1)).toEqual(Array.from({ length: 395 - second + 1 }, (_, at) => second + at));
    expect(second).toBeLessThan(300);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect(await position(), "it stops with the release").toBe(rested);
  });

  test(`${renderer}: a drag goes on after its start has scrolled far off the screen`, async ({ page }) => {
    const { terminal, copied } = await printed(
      page,
      "for i in $(seq 1 30); do echo line-$i-; done; printf '\\033]2;go\\007'; read x; for i in $(seq 31 230); do echo line-$i-; done; printf '\\033]2;gone\\007'",
      "line-30-",
      renderer === "webgl",
    );
    await enableCopyOnSelection(page);
    const from = await on(terminal, "line-20-", 0.2);
    const address = await terminal.getAttribute("data-terminal");
    if (address === null) throw new Error("the terminal has no address");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y, { steps: 2 });
    // Typed by a program, since a key of the person ends the selection: two hundred lines while the button is down.
    hcOn("host", ["send", address, "x"]);
    await expect(page.getByRole("region", { name: /gone/ })).toBeVisible({ timeout: 15_000 });
    // On a canvas the page's text comes after the pixels. It is all there once an empty row stands under the last line;
    // before that every line still has to move up by one.
    await expect
      .poll(async () => (await terminal.locator(".term-row").allTextContents()).slice(-2).map((row) => row.trim()), {
        timeout: 10_000,
      })
      .toEqual(["line-230-", ""]);
    const to = await on(terminal, "line-229-", 8.8);
    await page.mouse.move(to.x, to.y, { steps: 3 });
    await page.mouse.up();
    await expect.poll(async () => (await copied()).at(-1)).toBe(lines(20, 229).join("\n"));
  });
}

for (const renderer of ["dom", "webgl"] as const) {
  test(`${renderer}: a held selection is marked wherever part of it is on the screen, and copies whole from out of sight`, async ({
    page,
  }) => {
    const { terminal, copied } = await printed(page, "seq -f 'line-%g-' 1 400", "line-400-", renderer === "webgl");
    // In the history: the lines of the screen itself are always drawn.
    await wheel(page, terminal, 100);
    await drag(page, await on(terminal, "line-285-", 0.1), await on(terminal, "line-294-", 8.9));
    /** The marked lines, by the place each mark is drawn at. */
    const marked = (): Promise<(string | undefined)[]> =>
      terminal.evaluate((element) => {
        const rows = [...element.querySelectorAll(".term-row")];
        return [...element.querySelectorAll(".term-selection-cells > div")].map((mark) => {
          const { top, height } = mark.getBoundingClientRect();
          const at = (row: Element): number => Math.abs(row.getBoundingClientRect().top - top);
          return rows.find((row) => at(row) < height / 2)?.textContent?.trim();
        });
      });
    await expect.poll(marked).toEqual(lines(285, 294));
    await wheel(page, terminal, 180);
    await expect.poll(marked).toEqual([]);
    // Not kept drawn either: what is held is its text.
    await expect(terminal.locator(".term-row").filter({ hasText: "line-290-" })).toHaveCount(0);
    await pressShortcut(page, "terminal.copy");
    await expect.poll(copied).toEqual([lines(285, 294).join("\n")]);
    // Back until only its first lines are drawn: the rest is under the bottom edge, past the rows kept ready there.
    await wheel(page, terminal, -160);
    await expect.poll(async () => (await marked())[0]).toBe("line-285-");
    const part = await marked();
    expect(part).toEqual(lines(285, 284 + part.length));
    expect(part.length).toBeLessThan(10);
    await wheel(page, terminal, -20);
    await expect.poll(marked).toEqual(lines(285, 294));
  });
}

test("a drag over more than a thousand lines stops there: what is drawn and copied is whole up to that line", async ({
  page,
}) => {
  const { terminal, copied } = await printed(page, "seq -f 'line-%g-' 1 3000", "line-3000-");
  await enableCopyOnSelection(page);
  const from = await on(terminal, "line-2995-", 9.8);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y - 60, { steps: 3 });
  await wheel(page, terminal, 500);
  // The pointer rests: the lines came to it.
  await expect.poll(() => cells(terminal).count()).toBeGreaterThan(450);
  await wheel(page, terminal, 1_000);
  await page.mouse.move(from.x, from.y - 62);
  await expect.poll(() => cells(terminal).count()).toBe(1_000);
  await page.mouse.up();
  await expect.poll(async () => (await copied()).length).toBe(1);
  const taken = ((await copied())[0] ?? "").split("\n");
  expect(taken.slice(1)).toEqual(Array.from({ length: 999 }, (_, at) => `line-${1_997 + at}-`));
});

test("the hidden input never holds the scroll area open past the last row as scrollback trims (#5153)", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await importConfig(page, "scrollback-limit = 150000\n");
  await page.addInitScript(() => {
    const copies: string[] = [];
    Reflect.set(window, "copies", copies);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => "", writeText: async (text: string) => void copies.push(text) },
    });
  });
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await enableCopyOnSelection(page);
  await terminal.getByRole("textbox").focus();
  const program =
    "i=0; while :; do i=$((i+1)); printf 'open src/app/main.ts now %s %s\\n' $i \"$(printf '%*s' $((i%90)) '')\"; sleep 0.005; done";
  await page.keyboard.type(`clear; ${program}`);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  /** What the scroll area holds past the last drawn row: the padding, unless the field sits below it. */
  const gap = (): Promise<number> =>
    terminal.evaluate((element) => {
      const rows = [...element.querySelectorAll(".term-row:not(.term-scrollback-row)")];
      const last = rows.at(-1);
      if (last === undefined) return 0;
      const hostTop = element.getBoundingClientRect().top;
      return Math.round(element.scrollHeight - (last.getBoundingClientRect().bottom - hostTop + element.scrollTop));
    });
  const over = (column: number): Promise<{ x: number; y: number }> =>
    terminal.evaluate((element, col) => {
      const row = element.querySelectorAll(".term-row:not(.term-scrollback-row)")[14];
      if (row === undefined) throw new Error("the screen has no fifteenth line");
      const box = row.getBoundingClientRect();
      const cell = parseFloat(getComputedStyle(row).getPropertyValue("--term-cell-width"));
      return { x: box.left + col * cell, y: box.top + box.height / 2 };
    }, column);
  for (let n = 0; n < 4; n += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one page, one drag after the other
    await test.step(`drag ${n + 1}`, async () => {
      const from = await over(5.1);
      const to = await over(19.9);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 4 });
      await page.waitForTimeout(100);
      await page.mouse.up();
      await page.waitForTimeout(400);
      expect(await gap(), "the scroll area after the drag").toBeLessThanOrEqual(3);
      await page.mouse.click(to.x + 200, to.y + 60);
      await page.waitForTimeout(300);
    });
  }
});

/** Two panes beside one another: the left shows six numbered lines, the right a word of its own, Copy on selection on. */
async function besidePanes(page: Page, webgl: boolean) {
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.addInitScript(() => {
    const copies: string[] = [];
    Reflect.set(window, "copies", copies);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => copies.at(-1) ?? "", writeText: async (text: string) => void copies.push(text) },
    });
  });
  if (webgl) await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await enableCopyOnSelection(page);
  await terminal.getByRole("textbox").focus();
  await pressShortcut(page, "pane.split:right");
  await expect(page.locator("[data-terminal]").filter({ visible: true })).toHaveCount(2, { timeout: 15_000 });
  const panes = page.locator(".wterm");
  await expect(panes).toHaveCount(2);
  const beside = panes.last();
  await beside.getByRole("textbox").focus();
  await page.keyboard.type("clear; echo other-pane-word");
  await page.keyboard.press("Enter");
  await expect(beside).toContainText("other-pane-word", { timeout: 15_000 });
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("clear; for n in 1 2 3 4 5 6; do echo row-$n-text; done");
  await page.keyboard.press("Enter");
  const row3 = terminal.locator(".term-row").filter({ hasText: /^row-3-text\s*$/ });
  await expect(row3).toBeVisible({ timeout: 15_000 });
  await expect(terminal.locator(".term-row").filter({ hasText: /^row-6-text\s*$/ })).toBeVisible();
  let last = "";
  await expect
    .poll(
      async () => {
        const now = JSON.stringify([await terminal.boundingBox(), await row3.boundingBox()]);
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [500] },
    )
    .toBe(true);
  const copied = (): Promise<string[]> => page.evaluate(() => Reflect.get(window, "copies") as string[]);
  const reset = (): Promise<void> => page.evaluate(() => void (Reflect.get(window, "copies") as string[]).splice(0));
  return { terminal, row3, copied, reset };
}

for (const renderer of ["dom", "webgl"] as const)
  for (const shift of [false, true])
    for (const side of ["right", "left"] as const)
      test(`${renderer}${shift ? " Shift" : ""}: a drag past the ${side} edge of a pane stops at the row at its height and copies only its text (#5153)`, async ({
        page,
      }) => {
        const { row3, copied, reset } = await besidePanes(page, renderer === "webgl");
        const box = await row3.boundingBox();
        const whole = await page.locator(".wterm").first().boundingBox();
        if (box === null || whole === null) throw new Error("the terminal is not laid out");
        const cell = await row3.evaluate((element) =>
          Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
        );
        const y = box.y + box.height / 2;
        const to = side === "right" ? whole.x + whole.width + 12 : whole.x - 6;
        await reset();
        await page.mouse.move(box.x + cell * 4.1, y);
        if (shift) await page.keyboard.down("Shift");
        await page.mouse.down();
        await page.mouse.move(to, y, { steps: 12 });
        await page.mouse.up();
        if (shift) await page.keyboard.up("Shift");
        await expect.poll(copied).toEqual([side === "right" ? "3-text" : "row-"]);
      });

for (const renderer of ["dom", "webgl"] as const)
  for (const side of ["right", "left"] as const)
    test(`${renderer}: a drag that leaves the ${side} side and goes down over rows keeps them up to the pointer's side (#5153)`, async ({
      page,
    }) => {
      const { terminal, row3, copied, reset } = await besidePanes(page, renderer === "webgl");
      const from = await row3.boundingBox();
      const row6 = terminal.locator(".term-row").filter({ hasText: /^row-6-text\s*$/ });
      const to = await row6.boundingBox();
      const whole = await page.locator(".wterm").first().boundingBox();
      if (from === null || to === null || whole === null) throw new Error("the terminal is not laid out");
      const cell = await row3.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
      );
      await reset();
      await page.mouse.move(from.x + cell * 4.1, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(side === "right" ? whole.x + whole.width + 12 : whole.x - 6, to.y + to.height / 2, {
        steps: 12,
      });
      await page.mouse.up();
      await expect
        .poll(copied)
        .toEqual([side === "right" ? "3-text\nrow-4-text\nrow-5-text\nrow-6-text" : "3-text\nrow-4-text\nrow-5-text"]);
    });

for (const renderer of ["dom", "webgl"] as const)
  test(`${renderer}: a drag past the bottom edge scrolls forward and copies every line on the way (#5153)`, async ({
    page,
  }) => {
    const { terminal, copied } = await printed(
      page,
      "for i in $(seq 1 400); do echo line-$i-; done",
      "line-400-",
      renderer === "webgl",
    );
    await enableCopyOnSelection(page);
    const whole = await terminal.boundingBox();
    if (whole === null) throw new Error("the terminal is not laid out");
    await page.mouse.move(whole.x + whole.width / 2, whole.y + whole.height / 2);
    await wheel(page, terminal, 100);
    const picked = await terminal.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const row = [...element.querySelectorAll(".term-row")].find((each) => {
        const rect = each.getBoundingClientRect();
        const text = each.textContent?.trim() ?? "";
        return (
          rect.top >= box.top &&
          rect.bottom <= box.bottom &&
          /^line-\d+-$/.test(text) &&
          Number(text.split("-")[1]) % 20 === 0
        );
      });
      if (row === undefined) return null;
      const rect = row.getBoundingClientRect();
      const cell = Number.parseFloat(getComputedStyle(row).getPropertyValue("--term-cell-width"));
      return { text: row.textContent?.trim() ?? "", x: rect.left + cell * 0.5, y: rect.top + rect.height / 2 };
    });
    if (picked === null) throw new Error("no numbered line is in view");
    const position = (): Promise<number> => terminal.evaluate((element) => element.scrollTop);
    const start = await position();
    await page.mouse.move(picked.x, picked.y);
    await page.mouse.down();
    await page.mouse.move(picked.x, whole.y + whole.height + 20, { steps: 4 });
    await expect.poll(async () => (await position()) - start, { timeout: 20_000 }).toBeGreaterThan(400);
    await page.mouse.up();
    await expect.poll(async () => (await copied()).length).toBe(1);
    const taken = ((await copied())[0] ?? "").split("\n");
    const from = Number(/^line-(\d+)-$/.exec(picked.text)?.[1]);
    expect(taken.length, "it took several lines while it scrolled").toBeGreaterThan(3);
    expect(taken.map((line) => Number(/^line-(\d+)-$/.exec(line)?.[1]))).toEqual(
      Array.from({ length: taken.length }, (_, at) => from + at),
    );
    const rested = await position();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect(await position(), "it stops with the release").toBe(rested);
  });
