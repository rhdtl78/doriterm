// New tab focuses the terminal it started even when the feed lists that terminal after another machine.list read has
// come back: the tab waits for its terminal instead of being dropped as gone. A terminal is already open, as in a
// workspace in use; with none, the first-live rule would reopen the new one and hide the drop.
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, terminalCount, test, pressNewTab } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";

const idOf = (frame: string): string | undefined => /"id":(\d+)/.exec(frame)?.[1];

/** The newest terminal in the page: hc numbers terminals t1 ... t19, t1b, t1c ... */
const newestTerminal = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const ids = [...document.querySelectorAll("[data-terminal]")].map((el) => el.getAttribute("data-terminal") ?? "");
    return ids.toSorted((a, b) => b.length - a.length || (a < b ? 1 : a > b ? -1 : 0))[0] ?? "";
  });

test("a New tab whose terminal the feed lists only after a machine.list read still opens and takes focus", async ({
  page,
}) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  const answersTo = (method: string): readonly string[] => {
    const ids = new Set(
      socket
        .sent()
        .filter((frame) => frame.includes(`"method":"${method}"`))
        .map(idOf),
    );
    return socket.received().filter((frame) => frame.includes('"result"') && ids.has(idOf(frame)));
  };
  const answers = (method: string): number => answersTo(method).length;
  // The first terminal is shown as soon as the feed lists it, which can be before its own terminal.run has answered.
  await expect.poll(() => answers("terminal.run"), { timeout: 15_000 }).toBe(1);
  const started = answers("terminal.run");
  // The feed (events.subscribe's channel) falls behind the RPC answers, as on a loaded host: its events, heartbeats and
  // resyncs wait, in order, while terminal.run and machine.list answer.
  const release = socket.holdFromHost('"method":"event"', '"method":"heartbeat"', '"method":"missed"');
  await pressNewTab(
    page
      .getByRole("button", { name: "New tab" })
      .or(page.getByRole("button", { name: "New terminal" }))
      .first(),
  );
  await expect.poll(() => answers("terminal.run"), { timeout: 15_000 }).toBe(started + 1);
  const address = /"address":"([^"]+)"/.exec(answersTo("terminal.run").at(-1) ?? "")?.[1];
  if (address === undefined) throw new Error("terminal.run answered without an address");

  // A machine.list read lands while the feed has not listed the new terminal yet (the timer does this every 10 s).
  const listed = answers("machine.list");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => answers("machine.list"), { timeout: 15_000 }).toBeGreaterThan(listed);
  release();

  const focused = page.locator(`[data-focused="true"] [data-terminal="${address}"]`);
  await expect(focused).toBeVisible({ timeout: 15_000 });
  await expect(focused).toContainText("$", { timeout: 15_000 });
});

// The other order: the feed lists the terminal before terminal.run answers. Once listed, the feed and machine.list are
// held until focus has moved, so nothing but the answer can move it: the new tab must take focus as the answer lands,
// not on a later event. The holds prove the order; how long the page takes to render it depends on the host.

test("a New tab whose terminal the feed lists before terminal.run answers takes focus as the answer lands", async ({
  page,
}) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  const count = await terminalCount(page);
  const focused = page.locator('[data-focused="true"] [data-terminal]');
  const before = await focused.getAttribute("data-terminal");
  const releaseList = socket.hold("machine.list");
  const releaseAnswers = socket.holdFromHost('"result"');
  await pressNewTab(
    page
      .getByRole("button", { name: "New tab" })
      .or(page.getByRole("button", { name: "New terminal" }))
      .first(),
  );
  await count.grown();
  const releaseFeed = socket.holdFromHost('"method":"event"', '"method":"heartbeat"', '"method":"missed"');
  releaseAnswers();
  await expect
    .poll(async () => (await focused.getAttribute("data-terminal").catch(() => null)) !== before, {
      intervals: [10],
      timeout: 5_000,
    })
    .toBe(true);
  releaseFeed();
  releaseList();
});

// Two New tabs asked for in a row while their runs are unanswered: the app moving the view to the first terminal's tab
// is not the person going elsewhere, so the newest terminal takes the view and the keyboard.
test("two New tabs asked for in a row with their answers held: the newest takes the view and the keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  const before = await page.getByRole("tab").count();
  const runs = (): number => socket.sent().filter((frame) => frame.includes('"method":"terminal.run"')).length;
  const start = runs();
  const release = socket.holdFromHost('"result":{"address"');
  const newTab = page
    .getByRole("button", { name: "New tab" })
    .or(page.getByRole("button", { name: "New terminal" }))
    .first();
  await pressNewTab(newTab);
  await pressNewTab(newTab);
  await expect.poll(runs, { timeout: 15_000 }).toBe(start + 2);
  release();
  await expect(page.getByRole("tab")).toHaveCount(before + 2, { timeout: 15_000 });
  const newest = await newestTerminal(page);
  await expect(page.locator('[role="tabpanel"]:not([hidden]) [data-terminal]')).toHaveAttribute(
    "data-terminal",
    newest,
    { timeout: 15_000 },
  );
  await expect(page.locator(`[data-terminal="${newest}"]`).getByRole("textbox")).toBeFocused({ timeout: 15_000 });
});

// The same two starts with the older answer held back until the newer terminal is in view: the newer terminal stays in
// front, with the keyboard, when the older answer lands last.
test("two New tabs asked for in a row with the older answer last: the newest stays in view with the keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  const before = await page.getByRole("tab").count();
  const runs = (): number => socket.sent().filter((frame) => frame.includes('"method":"terminal.run"')).length;
  // Hold the page's run requests until both are sent, so the first one's id is known before the host answers either.
  const releaseRuns = socket.hold("terminal.run");
  const start = runs();
  const newTab = page
    .getByRole("button", { name: "New tab" })
    .or(page.getByRole("button", { name: "New terminal" }))
    .first();
  await pressNewTab(newTab);
  await pressNewTab(newTab);
  await expect.poll(runs, { timeout: 15_000 }).toBe(start + 2);
  const firstId = idOf(
    socket
      .sent()
      .filter((frame) => frame.includes('"method":"terminal.run"'))
      .at(start) ?? "",
  );
  if (firstId === undefined) throw new Error("the first terminal.run was sent without an id");
  const releaseFirst = socket.holdFromHost((frame) => frame.includes('"result"') && idOf(frame) === firstId);
  releaseRuns();
  await expect(page.getByRole("tab")).toHaveCount(before + 1, { timeout: 15_000 });
  const newest = await newestTerminal(page);
  await expect(page.locator('[role="tabpanel"]:not([hidden]) [data-terminal]')).toHaveAttribute(
    "data-terminal",
    newest,
  );
  await expect(page.locator(`[data-terminal="${newest}"]`).getByRole("textbox")).toBeFocused({ timeout: 15_000 });
  releaseFirst();
  await expect(page.getByRole("tab")).toHaveCount(before + 2, { timeout: 15_000 });
  await expect(page.locator('[role="tabpanel"]:not([hidden]) [data-terminal]')).toHaveAttribute(
    "data-terminal",
    newest,
  );
  await expect(page.locator(`[data-terminal="${newest}"]`).getByRole("textbox")).toBeFocused();
});

// A terminal in view ends while a New tab's run is unanswered: the app falls back to the neighbour tab, which is the app
// moving the view, not the person. The late terminal still takes the front with the keyboard.
test("a New tab whose run answers after the terminal in view ends takes the front with the keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  const newTab = page
    .getByRole("button", { name: "New tab" })
    .or(page.getByRole("button", { name: "New terminal" }))
    .first();
  await pressNewTab(newTab);
  await expect(page.getByRole("tab")).toHaveCount(2, { timeout: 15_000 });
  const visible = page.locator('[role="tabpanel"]:not([hidden]) [data-terminal]');
  await expect(visible.getByRole("textbox")).toBeFocused({ timeout: 15_000 });
  const second = await visible.getAttribute("data-terminal");
  // The terminal in view ends, and the app falls back to its neighbour tab.
  await page.keyboard.type("sleep 2; exit");
  await page.keyboard.press("Enter");
  const release = socket.holdFromHost('"result":{"address"');
  await pressNewTab(newTab);
  await expect.poll(async () => visible.getAttribute("data-terminal"), { timeout: 15_000 }).not.toBe(second);
  const fell = await visible.getAttribute("data-terminal");
  release();
  const answered = (): string | undefined =>
    socket
      .received()
      .map((frame) => /"result":\{"address":"([^"]+)"/.exec(frame)?.[1])
      .findLast((each) => each !== undefined);
  await expect.poll(answered, { timeout: 15_000 }).toBeDefined();
  const newest = answered();
  if (newest === undefined) throw new Error("terminal.run answered without an address");
  expect(newest).not.toBe(fell);
  expect(newest).not.toBe(second);
  await expect(visible).toHaveAttribute("data-terminal", newest, { timeout: 15_000 });
  await expect(page.locator(`[data-terminal="${newest}"]`).getByRole("textbox")).toBeFocused({ timeout: 15_000 });
});
