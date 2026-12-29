// #5563: a join that uses the invite of Connect a device is answered in that dialog, beside the digits it may show, with
// nothing over it. The app is paired with another computer and adds the one it runs on: the shell is stood in, and a
// second real host does its join.
import type { Browser, Locator, Page } from "@playwright/test";
import { shownDigits } from "./browser-mesh-page.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { switchConnectTab } from "./connect-tabs.ts";
import { expect, test } from "./fixtures.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

/**
 * The middle of an element that is on the screen whole, with nothing drawn over that point; else what is wrong. A button
 * that waits for its digits lets the point through to its own form.
 */
const uncovered = (target: Locator): Promise<{ readonly x: number; readonly y: number } | string> =>
  target.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight) return "off the screen";
    const [x, y] = [(left + right) / 2, (top + bottom) / 2];
    const hit = document.elementFromPoint(x, y);
    return (element.closest("form") ?? element).contains(hit)
      ? { x, y }
      : `covered by ${hit?.tagName} ${hit?.textContent?.slice(0, 40)}`;
  });

async function press(page: Page, target: Locator): Promise<void> {
  await expect.poll(() => uncovered(target)).toEqual({ x: expect.any(Number), y: expect.any(Number) });
  const at = await uncovered(target);
  if (typeof at !== "string") await page.mouse.click(at.x, at.y);
}

/** The page pairs with this host and opens Connect a device, on a narrow screen from Devices. */
async function connectOn(page: Page, host: FakeRelayHost): Promise<Locator> {
  await host.route(page);
  await page.goto(await host.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click({ timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 600) {
    const sections = page.getByRole("navigation", { name: "Sections" });
    await sections.getByRole("button", { name: "Devices" }).click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Add a device" }).click();
    await page.getByRole("menuitem", { name: "Pair a phone" }).click();
  } else await page.getByRole("button", { name: "Connect a device" }).first().click({ timeout: 60_000 });
  return page.getByRole("dialog", { name: "Connect a device" });
}

/**
 * Stands in for the shell's join: this computer's host shows its digits here once `show` is resolved, and is in once they
 * are `answered`.
 */
async function standInShell(page: Page, host: FakeRelayHost, show: Promise<void> = Promise.resolve()) {
  const answered = Promise.withResolvers<void>();
  await page.exposeFunction("joinHere", (link: string) =>
    host.join(link, async (digits) => {
      await show;
      await page.evaluate((shown) => Reflect.get(window, "showDigits")(shown), digits);
      await answered.promise;
    }),
  );
  await page.addInitScript(() => {
    Reflect.set(window, "doriface", {
      localCore: async () => null,
      onMeshJoinDigits: (listen: unknown) => Reflect.set(window, "showDigits", listen),
      meshJoin: async (link: string) => {
        await Reflect.get(window, "joinHere")(link);
        return { joined: { meshId: "m1", hostId: "h1" } };
      },
    });
  });
  return answered;
}

for (const [width, height, how] of [
  [1280, 800, "mouse"],
  [1024, 640, "keyboard"],
  [480, 800, "mouse"],
] as const)
  test(`at ${width}x${height} adding this computer shows its digits and the question for them together, answered by ${how}`, async ({
    page,
  }, info) => {
    test.setTimeout(150_000);
    const other = await startFakeRelayHost({ terminal: true });
    try {
      await page.setViewportSize({ width, height });
      const answered = await standInShell(page, other);
      const dialog = await connectOn(page, other);
      await switchConnectTab(dialog, "Computer");
      await dialog.getByRole("button", { name: "Add this computer" }).click();

      const digits = dialog.getByLabel("Digits of this computer");
      await expect(digits).toHaveText(/^\d{3} \d{3}$/, { timeout: 60_000 });
      const field = dialog.getByRole("textbox", { name: "Six digits shown on your new machine" });
      const letIn = dialog.getByRole("button", { name: "Let it in" });
      await expect(field).toHaveCount(1);
      // Both at once and without scrolling: the digits are read while they are typed.
      const seen = { x: expect.any(Number), y: expect.any(Number) };
      await expect.poll(() => Promise.all([digits, field, letIn].map(uncovered))).toEqual([seen, seen, seen]);
      // One question on the screen: no second one that cannot be pressed.
      await expect(page.locator("input[inputmode=numeric]")).toHaveCount(1);
      await page.screenshot({ path: info.outputPath("asked.png") });
      const code = await digits.innerText();
      if (how === "mouse") {
        await press(page, field);
        await page.keyboard.type(code);
        await press(page, letIn);
      } else {
        await dialog.getByRole("button", { name: "Computer", exact: true }).focus();
        await expect
          .poll(async () => {
            await page.keyboard.press("Tab");
            return field.evaluate((element) => element === document.activeElement);
          })
          .toBe(true);
        await page.keyboard.type(code);
        await page.keyboard.press("Enter");
      }
      answered.resolve();
      await expect(dialog.getByText("This computer was added")).toBeVisible({ timeout: 60_000 });
    } finally {
      await other.stop();
    }
  });

// #5581: the question alone was scrolled into view, so digits that came above a question already in view stayed hidden.
test("at 480x800 digits that arrive above a scrolled-down dialog come into view with the question", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const other = await startFakeRelayHost({ terminal: true });
  try {
    await page.setViewportSize({ width: 480, height: 800 });
    const show = Promise.withResolvers<void>();
    const answered = await standInShell(page, other, show.promise);
    const dialog = await connectOn(page, other);
    await switchConnectTab(dialog, "Computer");
    const add = dialog.getByRole("button", { name: "Add this computer" });
    await add.click();
    const field = dialog.getByRole("textbox", { name: "Six digits shown on your new machine" });
    const letIn = dialog.getByRole("button", { name: "Let it in" });
    await expect(field).toHaveCount(1, { timeout: 60_000 });
    // The person has scrolled down to the question before this computer has its digits.
    await add.evaluate((element) => element.scrollIntoView({ block: "start" }));
    const seen = { x: expect.any(Number), y: expect.any(Number) };
    await expect.poll(() => Promise.all([field, letIn].map(uncovered))).toEqual([seen, seen]);
    show.resolve();
    const digits = dialog.getByLabel("Digits of this computer");
    await expect(digits).toHaveText(/^\d{3} \d{3}$/, { timeout: 60_000 });
    await expect.poll(() => Promise.all([digits, field, letIn].map(uncovered))).toEqual([seen, seen, seen]);
    await press(page, field);
    await page.keyboard.type(await digits.innerText());
    await press(page, letIn);
    answered.resolve();
    await expect(dialog.getByText("This computer was added")).toBeVisible({ timeout: 60_000 });
  } finally {
    await other.stop();
  }
});

/** Another browser opens the invite the dialog shows and asks to join; the digits it shows. */
async function asksToJoin(browser: Browser, baseURL: string | undefined, host: FakeRelayHost, dialog: Locator) {
  await expect(dialog.getByRole("img", { name: "Invite QR code" })).toBeVisible({ timeout: 30_000 });
  const link = (await dialog.getByLabel("Invite link").textContent()) ?? "";
  const context = await browser.newContext({ serviceWorkers: "block", ...(baseURL === undefined ? {} : { baseURL }) });
  const page = await context.newPage();
  await host.route(page);
  await page.goto(`/pair${link.slice(link.indexOf("#"))}`);
  await page.getByLabel("This browser's name").fill("other-browser");
  await page.getByRole("button", { name: "Join", exact: true }).click();
  const digits = await shownDigits(page);
  await page.getByRole("button", { name: "The codes match", exact: true }).click();
  return { page, digits, close: () => context.close() };
}

for (const [width, height] of [
  [1280, 800],
  [390, 844],
] as const)
  test(`at ${width}x${height} a browser that used the invite is let in on the Phone or browser tab`, async ({
    page,
    browser,
    baseURL,
  }, info) => {
    test.setTimeout(150_000);
    const host = await startFakeRelayHost({ terminal: true });
    try {
      await page.setViewportSize({ width, height });
      const dialog = await connectOn(page, host);
      const other = await asksToJoin(browser, baseURL, host, dialog);
      const field = dialog.getByRole("textbox", { name: "Six digits shown on your new browser" });
      await press(page, field);
      await expect(page.locator("input[inputmode=numeric]")).toHaveCount(1);
      await page.keyboard.type(other.digits);
      await page.screenshot({ path: info.outputPath("asked.png") });
      await press(page, dialog.getByRole("button", { name: "Let it in" }));
      await expect(dialog.getByText("other-browser joined")).toBeVisible({ timeout: 60_000 });
      await expect(other.page).toHaveURL(/\/settings#machines$/, { timeout: 60_000 });
      await other.close();
    } finally {
      await host.stop();
    }
  });

test("a question left open in the dialog is asked over the workspace once the dialog is closed", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(150_000);
  const host = await startFakeRelayHost({ terminal: true });
  try {
    const dialog = await connectOn(page, host);
    const other = await asksToJoin(browser, baseURL, host, dialog);
    await expect(dialog.getByRole("button", { name: "Let it in" })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-join-request]")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Done" }).click();
    const card = page.locator("[data-join-request]");
    await press(page, card.getByRole("textbox"));
    await page.keyboard.type(other.digits);
    await press(page, card.getByRole("button", { name: "Let it in" }));
    await expect(other.page).toHaveURL(/\/settings#machines$/, { timeout: 60_000 });
    await other.close();
  } finally {
    await host.stop();
  }
});

test("in the desktop app Settings, Machines opens Connect a device on Computer", async ({ page }) => {
  await page.addInitScript(
    (own) => Reflect.set(window, "doriface", { localCore: async () => null, startLocalHost: async () => own }),
    { url: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`, token: E2E_TOKEN },
  );
  await page.goto("/settings#machines");
  await page.getByRole("button", { name: "Connect a device" }).first().click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "Connect a device" });
  await expect(dialog.getByRole("button", { name: "Computer", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByLabel("Join command")).toBeVisible({ timeout: 20_000 });
});
