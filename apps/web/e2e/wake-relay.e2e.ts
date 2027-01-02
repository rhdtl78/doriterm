import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { lastKeyAnswered, noteAnswers } from "./answered-keys.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";
import { type RelayLine, relayLine } from "./relay-line.ts";
import { pairAndOpenTerminal, type RelayHost, startRelayHost } from "./relay-terminal.ts";

// A page that wakes asks its line for a sign of life before it writes a key into it (#1370): the twin of
// wake-input-held.e2e.ts over the real relay code, with its session, its encryption and its credit (#2289).
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.setTimeout(300_000);

let host: RelayHost;
let line: RelayLine;
let terminal: Locator;

test.beforeEach(async ({ page }) => {
  host = await startRelayHost();
  line = relayLine();
  await noteAnswers(page);
  await page.clock.install();
  terminal = await pairAndOpenTerminal(page, host, { phone: false, observer: line.observer });
  await terminal.getByRole("textbox").focus();
});
test.afterEach(() => host.stop());

const file = (name: string): string => test.info().outputPath(name);
const lines = (name: string): readonly string[] =>
  existsSync(file(name)) ? readFileSync(file(name), "utf8").trim().split("\n") : [];
const run = async (page: Page, command: string): Promise<void> => {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
};
/** Tells the page it has just become visible, and resolves once the check it sends is out. */
const wakeUp = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    const [write, noted] = [JSON.stringify.bind(JSON), { out: false }];
    JSON.stringify = ((...args: Parameters<typeof write>) => {
      if (Reflect.get(Object(args[0]), "method") === "terminal.list") noted.out = true;
      return write(...args);
    }) as typeof JSON.stringify;
    Object.assign(window, { wakeCheck: noted });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => Reflect.get(Reflect.get(window, "wakeCheck") as object, "out") === true);
};
const notice = (page: Page): Locator => page.locator("[data-held-input]");

test("over the relay, a command typed while a wake checks the line waits for the answer, then runs once", async ({
  page,
}) => {
  // Answers the question whether the shell has had its turn while the page heard nothing.
  await run(page, `(until [ -e '${file("typed")}' ]; do sleep 0.1; done; touch '${file("turn")}') &`);
  await page.keyboard.type(
    `[ -e '${file("answers")}' ] && echo after >> '${file("ran")}' || echo before >> '${file("ran")}'`,
  );
  await lastKeyAnswered(page);
  // The page gives the check 1.5 s and then takes a new line: with its clock stopped, that time never ends.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  line.pauseAnswers();
  await wakeUp(page);
  // What the page writes still arrives: an Enter it did not hold would run the command now.
  await page.keyboard.press("Enter");
  writeFileSync(file("typed"), "");
  await expect.poll(() => existsSync(file("turn")), { timeout: 15_000 }).toBe(true);
  writeFileSync(file("answers"), "");
  line.goOn();
  await page.clock.resume();
  await expect.poll(() => lines("ran"), { timeout: 15_000 }).toEqual(["after"]);
  await expect(notice(page)).toHaveCount(0);
});

test("over the relay, a command typed while a wake check gets no answer runs once on the next line, and nothing is in doubt", async ({
  page,
}) => {
  await run(page, "true");
  await lastKeyAnswered(page);
  line.silence();
  await wakeUp(page);
  await run(page, `echo once >> '${file("ran")}'`);
  line.back();
  await expect.poll(() => lines("ran"), { timeout: 30_000 }).toEqual(["once"]);
  await expect(notice(page)).toHaveCount(0);
  await run(page, `echo then >> '${file("ran")}'`);
  await expect.poll(() => lines("ran"), { timeout: 15_000 }).toEqual(["once", "then"]);
});
