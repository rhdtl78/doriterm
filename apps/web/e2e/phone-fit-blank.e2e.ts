import type { Browser, Locator, Page } from "@playwright/test";
import { startIdleShell } from "./agents.ts";
import { coreSize, sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { HANGEUL, typeHangul } from "./hangul-edits.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { fakeSoftKeyboard } from "./phone-key-bar.ts";
import { drawWithDom, drawWithWebgl } from "./preedit-ink.ts";
import { secondDevice } from "./second-device.ts";
import { Touch } from "./touch.ts";

// #5564: a portrait phone that watches a wider terminal shows its grid scaled down (pty-fit-scale.ts). Its view is full of
// the terminal's own lines at the end and anywhere in the history, follows new output, and takes presses where they land.
test.use({
  serviceWorkers: "block",
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 2,
});

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
});

const numbered = (from: number, to: number): string =>
  `i=${from}; while [ $i -le ${to} ]; do printf 'LINE-%03d of the output\\n' $i; i=$((i+1)); done`;

async function enter(page: Page, line: string): Promise<void> {
  await page.keyboard.insertText(line);
  await page.keyboard.press("Enter");
}

/** A terminal a desktop leads the size of, holding LINE-001 to LINE-200, and what closes the desktop. */
async function desktopLeads(browser: Browser, name: string, then = "") {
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

async function watch(viewer: Page, address: string): Promise<Locator> {
  await viewer.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
  const terminal = viewer.locator(`[data-terminal="${address}"]:visible`);
  await expect(terminal).toHaveAttribute("data-pty-fit-scale", /^0\./, { timeout: 20_000 });
  return terminal;
}

/**
 * What the view shows, top to bottom: "full" when rows cover it from edge to edge and their line numbers run on without a
 * break, otherwise what is wrong. The WebGL canvas, where it draws, must lie on the live rows.
 */
const shown = (terminal: Locator) =>
  terminal.evaluate((element) => {
    const top = element.getBoundingClientRect().top + element.clientTop;
    const bottom = top + element.clientHeight;
    const every = [...element.querySelectorAll<HTMLElement>(".term-grid > .term-row")];
    const rows = every
      .map((row) => ({ box: row.getBoundingClientRect(), line: Number(/LINE-(\d+)/.exec(row.textContent ?? "")?.[1]) }))
      .filter(({ box }) => box.bottom > top + 0.5 && box.top < bottom - 0.5);
    const lines = rows.map(({ line }) => line).filter((line) => !Number.isNaN(line));
    const row = every[0]?.getBoundingClientRect().height ?? 0;
    const gaps = rows.map(({ box }, index) => box.top - (rows[index - 1]?.box.bottom ?? box.top));
    const canvas = element.querySelector<HTMLElement>(".term-gpu-canvas:not([hidden])")?.getBoundingClientRect();
    const live = element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect();
    const broken = lines.findIndex((line, index) => index > 0 && line !== (lines[index - 1] ?? 0) + 1);
    let state = "full";
    if (rows.length === 0) state = "blank";
    else if ((rows[0]?.box.top ?? 0) - top > row) state = "blank above";
    else if (bottom - (rows.at(-1)?.box.bottom ?? 0) > row) state = "blank below";
    else if (Math.max(...gaps) > 1) state = "blank between";
    else if (broken > 0) state = `LINE-${lines[broken]} after LINE-${lines[broken - 1]}`;
    else if (canvas !== undefined && Math.abs(canvas.top - (live?.top ?? 0)) > 1) state = "canvas off its rows";
    return {
      state,
      first: lines[0],
      last: lines.at(-1),
      gpu: canvas !== undefined,
      atEnd: element.scrollHeight - element.clientHeight - element.scrollTop < 2,
    };
  });

for (const width of [360, 390])
  for (const renderer of ["webgl", "dom"] as const) {
    const gpu = renderer === "webgl";
    test.describe(`${width} px, ${renderer}`, () => {
      test.beforeEach(async ({ page }) => {
        await (gpu ? drawWithWebgl : drawWithDom)(page);
        await fakeSoftKeyboard(page);
        await page.setViewportSize({ width, height: width === 360 ? 780 : 844 });
      });

      test("a phone watching a wider terminal is full of it at the end, with new output and up its history (#5564)", async ({
        page,
        browser,
      }) => {
        const { address, pc } = await desktopLeads(browser, `fit-${width}-${renderer}`);
        try {
          const size = coreSize(address);
          const terminal = await watch(page, address);
          await expect.poll(() => shown(terminal)).toMatchObject({ state: "full", last: 200, gpu, atEnd: true });

          await enter(pc, numbered(201, 260));
          await expect
            .poll(() => shown(terminal), { timeout: 15_000 })
            .toMatchObject({ state: "full", last: 260, gpu, atEnd: true });

          // Up the history by finger: a few rows, a part of the view, then as far as it goes.
          const touch = await Touch.on(page);
          const box = await terminal.boundingBox();
          if (box === null) throw new Error("the terminal has no box");
          const pull = async (distance: number): Promise<void> => {
            const from = { x: box.x + box.width / 2, y: box.y + 40 };
            const to = { x: from.x, y: from.y + distance };
            await touch.down(from);
            await touch.drag(from, to, 12);
            await touch.up(to);
          };
          let first = (await shown(terminal)).first ?? 0;
          for (const distance of [60, 160, 420]) {
            // oxlint-disable-next-line no-await-in-loop -- each pull starts where the one before it left the view
            await pull(distance);
            // oxlint-disable-next-line no-await-in-loop -- the rows it brought in are drawn before the next pull
            await expect
              .poll(async () => {
                const view = await shown(terminal);
                return view.state === "full" ? (view.first ?? first) < first : view.state;
              })
              .toBe(true);
            // oxlint-disable-next-line no-await-in-loop -- read once those rows are there
            first = (await shown(terminal)).first ?? 0;
          }
          await expect
            .poll(async () => {
              await pull(500);
              return terminal.evaluate((element) => element.scrollTop);
            })
            .toBe(0);
          await expect.poll(() => shown(terminal)).toMatchObject({ state: "full", first: 1, atEnd: false });
          expect(coreSize(address)).toBe(size);
        } finally {
          await pc.context().close();
        }
      });

      test("the view is as full with the cursor at the top of the screen, and its field stands on it (#5564)", async ({
        page,
        browser,
      }) => {
        const { address, pc } = await desktopLeads(
          browser,
          `fit-top-${width}-${renderer}`,
          "; printf '\\033[H'; sleep 600",
        );
        try {
          const terminal = await watch(page, address);
          await expect.poll(() => shown(terminal)).toMatchObject({ state: "full", last: 200, gpu, atEnd: true });
          const off = await terminal.evaluate((element) => {
            const field = element.querySelector("textarea")?.getBoundingClientRect();
            const row = element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect();
            if (field === undefined || row === undefined) return null;
            return [field.top - row.top, field.left - row.left, field.height - row.height].map(Math.abs);
          });
          expect(Math.max(...(off ?? [Number.NaN]))).toBeLessThan(1);
        } finally {
          await pc.context().close();
        }
      });
    });
  }

/** What the page last copied: the clipboard itself in Chromium; WebKit lets no test read it, so what was written to it. */
async function watchCopies(page: Page): Promise<() => Promise<string>> {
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
const cellAt = async (terminal: Locator, text: string, col: number) => {
  await expect(terminal).toContainText(text, { timeout: 15_000 });
  return terminal.evaluate(
    (element, wanted) => {
      const rows = [...element.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row)")];
      const at = rows.findLastIndex((row) => row.textContent?.startsWith(wanted.text) === true);
      const box = rows[at]?.getBoundingClientRect();
      if (box === undefined) throw new Error("no such row");
      const cell =
        Number.parseFloat(element.style.getPropertyValue("--term-cell-width")) * Number(element.dataset["ptyFitScale"]);
      return { x: box.left + (wanted.col + 0.5) * cell, y: box.top + box.height / 2, row: at + 1, cell };
    },
    { text, col },
  );
};

for (const renderer of ["webgl", "dom"] as const) {
  test(`a press in the scaled view selects, opens and types where it lands (#5564, ${renderer})`, async ({
    page,
    browser,
  }) => {
    const copied = await watchCopies(page);
    await (renderer === "webgl" ? drawWithWebgl : drawWithDom)(page);
    await fakeSoftKeyboard(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const { address, pc } = await desktopLeads(browser, `fit-press-${renderer}`);
    try {
      await enter(pc, "clear; echo 'ROW first second third https://example.com/fit end'");
      const terminal = await watch(page, address);
      const touch = await Touch.on(page);

      // "second" is cells 10 to 15 of its row: the finger is on its fourth letter, and the marking covers those cells.
      const word = await cellAt(terminal, "ROW first", 13);
      const marked = page.locator(".term-selection-cells > div");
      await touch.down(word);
      await expect(marked).toHaveCount(1);
      const mark = await marked.boundingBox();
      expect(Math.abs((mark?.x ?? 0) - (word.x - 3.5 * word.cell))).toBeLessThan(1);
      expect(Math.abs((mark?.width ?? 0) - 6 * word.cell)).toBeLessThan(1);
      await touch.up(word);
      await page.getByRole("menu", { name: "Selected text" }).getByRole("menuitem", { name: "Copy" }).click();
      await expect.poll(copied).toBe("second");

      const link = await cellAt(terminal, "ROW first", 40);
      await expect
        .poll(async () => {
          await touch.tap(link);
          return page.getByText("https://example.com/fit", { exact: true }).count();
        })
        .toBeGreaterThan(0);
      await page.keyboard.press("Escape");

      // Typing takes the size over: the scale goes, and the view stays at its end.
      await terminal.getByRole("textbox").focus();
      await enter(page, "echo typed-$((40+2))");
      await expect(terminal).toContainText("typed-42", { timeout: 15_000 });
      await expect(terminal).not.toHaveAttribute("data-pty-fit-scale");
      await expect.poll(() => sizesAgree(address, terminal), { timeout: 15_000 }).toBe("agree");
      await expect.poll(() => terminal.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop)).toBeLessThan(2);
    } finally {
      await pc.context().close();
    }
  });
}

/** The core's last lines with text on them, without trailing blanks, joined by "/". */
const lastLines = (address: string, count: number): string =>
  hcOn("host", ["read", address])
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line !== "" && !line.startsWith("[hc]"))
    .slice(-count)
    .join("/");

/**
 * How far the composing text is drawn from the two cells after "READY:" as the scaled grid shows them: the largest
 * distance of any of its edges, in screen px. Null while nothing is composed or the grid is not scaled.
 */
const offItsCells = (terminal: Locator) =>
  terminal.evaluate((element) => {
    const preedit = element.querySelector(".term-preedit");
    const glyph = preedit?.querySelector(".term-wide");
    const rows = [...element.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row, .term-preedit)")];
    const row = rows.findLast((each) => each.textContent?.startsWith("READY:"))?.getBoundingClientRect();
    const scale = Number(element.dataset["ptyFitScale"]);
    if (preedit == null || glyph == null || row === undefined || !(scale < 1)) return null;
    const cell = Number.parseFloat(element.style.getPropertyValue("--term-cell-width")) * scale;
    const left = row.left + 6 * cell;
    const edges = [preedit, glyph].flatMap((each) => {
      const box = each.getBoundingClientRect();
      return [box.left - left, box.right - left - 2 * cell, box.top - row.top, box.bottom - row.bottom];
    });
    return Math.max(...edges.map(Math.abs));
  });

const SYLLABLE = HANGEUL.slice(0, 3);

for (const renderer of ["webgl", "dom"] as const)
  // An input method that composes, as Android's and a desktop's do, and an iPhone's keyboard, which edits plain text.
  for (const keyboard of ["composition", "iphone"] as const)
    test(`한 is composed on its cells in the scaled view and arrives once (#5564, ${renderer}, ${keyboard})`, async ({
      page,
      browser,
      browserName,
    }) => {
      test.skip(keyboard === "composition" && browserName !== "chromium", "only Chromium lets a test compose");
      const gpu = renderer === "webgl";
      await (gpu ? drawWithWebgl : drawWithDom)(page);
      await fakeSoftKeyboard(page, { raiseOnFocus: false });
      await page.setViewportSize({ width: 390, height: 844 });
      // The program prints each character it reads at once, so the core's screen holds what was sent, copies included.
      const { address, pc } = await desktopLeads(
        browser,
        `fit-hangul-${renderer}-${keyboard}`,
        "; stty -icanon -echo; printf READY:; cat",
      );
      try {
        const size = coreSize(address);
        const terminal = await watch(page, address);
        await expect.poll(() => shown(terminal)).toMatchObject({ state: "full", last: 200, gpu, atEnd: true });
        await expect(terminal).toContainText("READY:");
        const field = terminal.getByRole("textbox");
        await field.focus();

        const cdp = keyboard === "composition" ? await page.context().newCDPSession(page) : null;
        for (const [index, [, text]] of SYLLABLE.entries()) {
          if (cdp !== null)
            // oxlint-disable-next-line no-await-in-loop -- each letter changes the syllable the one before it left
            await cdp.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 });
          // oxlint-disable-next-line no-await-in-loop -- as above
          else await typeHangul(field, "iphone", [SYLLABLE[index] ?? ["", ""]], undefined, SYLLABLE[index - 1]?.[1]);
          // oxlint-disable-next-line no-await-in-loop -- as above
          await expect(terminal.locator(".term-preedit")).toHaveText(text);
          // oxlint-disable-next-line no-await-in-loop -- as above
          await expect.poll(async () => (await offItsCells(terminal)) ?? Number.NaN).toBeLessThan(1);
        }
        // Nothing has been sent yet, so the desktop still leads and the view is still scaled, full and at its end.
        expect(await shown(terminal)).toMatchObject({ state: "full", atEnd: true });
        expect(lastLines(address, 1)).toBe("READY:");
        expect(coreSize(address)).toBe(size);

        // Finished, the syllable is sent, and with it the phone takes the size over: the scale goes.
        if (cdp !== null) await cdp.send("Input.insertText", { text: "한" });
        else await page.keyboard.press("Enter");
        await expect(terminal.locator(".term-preedit")).toHaveCount(0);
        await expect.poll(() => lastLines(address, 1), { timeout: 15_000 }).toBe("READY:한");
        await expect(terminal).not.toHaveAttribute("data-pty-fit-scale");
        // Once a key typed after it shows, everything sent before it has been read: a second 한 would stand before it.
        await page.keyboard.type("z\r");
        const all = cdp !== null ? "READY:한z" : "READY:한/z";
        await expect.poll(() => lastLines(address, all.split("/").length), { timeout: 15_000 }).toBe(all);
        await expect.poll(() => sizesAgree(address, terminal), { timeout: 15_000 }).toBe("agree");
        await expect.poll(() => shown(terminal)).toMatchObject({ state: "full", last: 200, atEnd: true });
      } finally {
        await pc.context().close();
      }
    });

test.describe("in a narrow browser window behind another, with a mouse", () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 520, height: 760 } });

  test("a link and a program that follows the mouse get the cell under the pointer (#5564)", async ({
    page,
    browser,
  }) => {
    // A window in use leads the size; headless Chromium calls every page focused, so this one is told it is behind.
    await page.addInitScript(() => Object.defineProperty(Document.prototype, "hasFocus", { value: () => false }));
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
});
