import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { routeRelaySockets } from "./relay-route.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";

// The web app paired with ONE mesh member answers an agent that asks on ANOTHER member's machine. The card's key goes the
// way of the person's keyboard, into the terminal the page has open; a call from the first machine
// is refused by the second one's host. Two real doriface-hosts with their own cores, joined through the
// private relay under wrangler dev (DORIFACE_RELAY_DIR), and skipped without one.
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const HELPER = join(import.meta.dirname, "..", "..", "..", "tests", "relay", "support", "web-mesh-hosts.ts");
let helper: ChildProcess | undefined;
let reader: AsyncIterator<string> | undefined;
let relayUrl = "";
let machine = "";

async function nextLine(prefix: string): Promise<string> {
  const next = await reader?.next();
  if (next === undefined || next.done === true) throw new Error(`mesh-hosts ended before a ${prefix.trim()} line`);
  return next.value.startsWith(prefix) ? next.value.slice(prefix.length) : nextLine(prefix);
}

async function startScenario(): Promise<void> {
  test.setTimeout(300_000);
  // Playwright sets FORCE_COLOR for its workers; wrangler would colour the line the helper waits for.
  const { FORCE_COLOR: _colour, ...inherited } = process.env;
  helper = spawn("bun", [HELPER], { stdio: ["pipe", "pipe", "inherit"], env: { ...inherited, NO_COLOR: "1" } });
  if (helper.stdout === null) throw new Error("mesh-hosts has no stdout");
  reader = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  ({ relayUrl, machine } = JSON.parse(await nextLine("READY ")) as { relayUrl: string; machine: string });
}

async function stopScenario(): Promise<void> {
  const running = helper;
  if (running === undefined) return;
  running.kill("SIGTERM");
  await expect.poll(() => running.exitCode ?? running.signalCode, { timeout: 90_000 }).not.toBeNull();
  helper = undefined;
  reader = undefined;
}

async function pairedWithA(browser: Browser, width: number, theme: "day" | "night"): Promise<Page> {
  const narrow = width < 600;
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width, height: narrow ? 844 : 900 },
    isMobile: narrow,
    hasTouch: narrow,
    colorScheme: theme === "day" ? "light" : "dark",
  });
  await context.addInitScript(
    (chosen) => localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] })),
    theme,
  );
  const page = await context.newPage();
  await routeRelaySockets(page, relayUrl);
  helper?.stdin?.write("PAIR\n");
  await page.goto(`/pair${await nextLine("LINK ")}`);
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await expect(page.getByText("This device now reaches the host through the relay")).toBeVisible({ timeout: 60_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click();
  return page;
}

const AGENTS = import.meta.dirname;

/** Starts an agent in the other machine's shell, from the page itself, and answers with its card and the keys it got. */
async function askedOnB(page: Page, dir: string, agent: string) {
  const log = join(dir, "keys.log");
  // The notice that a machine joined lies over the card's place until the person puts it away.
  await page.getByRole("button", { name: "Dismiss" }).click({ timeout: 60_000 });
  const row = page
    .getByRole("button", { name: /\bon-b\b/ })
    .filter({ hasText: machine })
    .first();
  await row.click({ timeout: 60_000 });
  const terminal = page.locator(`[data-terminal^="${machine}/"]:visible`).first();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.click();
  await page.keyboard.type(`bun ${join(AGENTS, agent).replace(" ", ` ${log} `)}\r`);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  const keys = (): unknown[] =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  return { address, card: page.locator(`[data-approval="${address}"]`), keys };
}

for (const width of [1440, 390]) {
  // Each case has its own two machines: its agent stays in the one shell there.
  test.describe(() => {
    let dir = "";
    test.beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), "df-mesh-ask-"));
      await startScenario();
    });
    test.afterAll(async () => {
      await stopScenario();
      rmSync(dir, { recursive: true, force: true });
    });

    test(`at ${width}, the card answers an agent on another mesh member, and a call from the first one is refused`, async ({
      browser,
    }) => {
      const page = await pairedWithA(browser, width, "day");
      const { address, card, keys } = await askedOnB(page, dir, "long-permission-agent.ts 1 whole");
      await expect(card).toContainText("echo step 1", { timeout: 30_000 });

      helper?.stdin?.write(`KEYS ${address}\n`);
      expect(await nextLine("KEYED ")).toBe("person_only");
      expect(keys()).toEqual([]);
      await expect(card).toBeVisible();

      await card.locator('[data-option="1"]').click();
      await expect.poll(keys, { timeout: 15_000 }).toEqual(["1"]);
      await expect(card).toHaveCount(0, { timeout: 15_000 });
      await expect(page.getByText(/did not go through|Not confirmed/)).toHaveCount(0);
      await page.context().close();
    });
  });
}

test.describe(() => {
  let dir = "";
  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "df-mesh-ask-"));
    await startScenario();
  });
  test.afterAll(async () => {
    await stopScenario();
    rmSync(dir, { recursive: true, force: true });
  });

  test("own words for a question on another mesh member arrive whole, then their Enter", async ({ browser }) => {
    const page = await pairedWithA(browser, 1440, "day");
    const { card, keys } = await askedOnB(page, dir, "fake-permission-agent.ts question");
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.locator('[data-option="4"]').click();
    await card.getByRole("textbox").fill("DuckDB please");
    await card.getByRole("button", { name: "Send" }).click();
    await expect.poll(() => keys().join(""), { timeout: 15_000 }).toMatch(/^4.*DuckDB please.*\r$/s);
    await expect(card).toHaveCount(0, { timeout: 15_000 });
    await page.context().close();
  });
});
