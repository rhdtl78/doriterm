import type { Locator, Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn, machineRow, machineState, newOn, reconnect, STATE_BOUND_MS, switchTo } from "./machine-switch.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";
import { pairAndOpenTerminal, RelayLink, startRelayHost } from "./relay-terminal.ts";

// #2003, #2289: keys typed as the line goes, on this computer and on an added machine, by the same steps. Whatever does
// not arrive is told, and nothing behind a gap arrives: "rm -r build/old" must not become "rm -r old". On this computer
// everything also arrives by itself after a short break; on an added machine that needs herdr-core (herdr-core#196).
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.setTimeout(300_000);

const KEYS = "abcdefghijklmnopqrst";
const BEFORE_THE_DROP = 5;

interface Leg {
  readonly terminal: Locator;
  readonly drop: () => Promise<void>;
  readonly restore: () => Promise<void>;
  readonly end: () => Promise<void>;
}

async function thisComputer(page: Page): Promise<Leg> {
  const host = await startRelayHost();
  const link = new RelayLink();
  return {
    terminal: await pairAndOpenTerminal(page, host, { phone: false, link }),
    drop: async () => {
      link.refuse(true);
      await link.drop();
    },
    restore: async () => {
      const opened = link.opened();
      link.refuse(false);
      await expect.poll(() => link.opened(), { timeout: 30_000 }).toBeGreaterThan(opened);
    },
    end: () => host.stop(),
  };
}

const LEGS: Readonly<Record<string, (page: Page) => Promise<Leg>>> = {
  "this computer": thisComputer,
  "an added machine": async (page) => {
    await page.goto("/");
    await expect(machineRow(page)).toContainText("connected", { timeout: 40_000 });
    await newOn(page).click({ force: true });
    const focused = page.locator('[data-focused="true"] [data-terminal]');
    await expect(focused).toHaveAttribute("data-terminal", new RegExp(`^${MACHINE_NAME}/t`), {
      timeout: 15_000,
    });
    const address = (await focused.getAttribute("data-terminal")) ?? "";
    const terminal = page.locator(`[data-terminal="${address}"]`);
    await expect(terminal).toContainText("$", { timeout: 15_000 });
    return {
      terminal,
      drop: async () => switchTo("drop"),
      restore: async () => {
        await expect.poll(machineState, { timeout: 10_000 }).toBe("unreachable");
        reconnect();
        await expect.poll(machineState, { timeout: STATE_BOUND_MS }).toBe("connected");
      },
      end: async () => {
        reconnect();
        hcOn("machine", ["kill", address.slice(MACHINE_NAME.length + 1)]);
      },
    };
  },
};

const notice = (page: Page): Locator =>
  page.locator("[data-held-input], [data-unsent-input]").filter({ visible: true });

/** Types the keys while the line goes and comes back; `received` is what the program has got. */
async function typeAsTheLineGoes(page: Page, leg: Leg): Promise<() => string> {
  const file = test.info().outputPath("received");
  const received = (): string => (existsSync(file) ? readFileSync(file, "latin1") : "");
  await leg.terminal.getByRole("textbox").focus();
  await page.keyboard.type(`stty raw -echo; echo rec''ording; cat > ${file}`);
  await page.keyboard.press("Enter");
  await expect(leg.terminal).toContainText("recording", { timeout: 20_000 });

  await page.keyboard.type(KEYS.slice(0, BEFORE_THE_DROP), { delay: 100 });
  await expect.poll(received).toBe(KEYS.slice(0, BEFORE_THE_DROP));
  const dropped = leg.drop();
  await page.keyboard.type(KEYS.slice(BEFORE_THE_DROP), { delay: 100 });
  await dropped;
  await leg.restore();
  return received;
}

for (const [name, open] of Object.entries(LEGS)) {
  test(`${name}: keys typed as the line goes arrive, or the person is told, and none arrives behind a gap`, async ({
    page,
  }) => {
    const leg = await open(page);
    try {
      const received = await typeAsTheLineGoes(page, leg);
      await expect
        .poll(async () => received() === KEYS || (await notice(page).count()) > 0, {
          message: "all keys arrived, or a notice stands",
          timeout: 30_000,
        })
        .toBe(true);
      expect(KEYS.startsWith(received()), `nothing behind a gap: ${received()}`).toBe(true);
    } finally {
      await leg.end();
    }
  });
}

test("this computer: keys typed as the line goes all arrive after a short break, and nothing is said", async ({
  page,
}) => {
  const leg = await thisComputer(page);
  try {
    const received = await typeAsTheLineGoes(page, leg);
    await expect.poll(received, { timeout: 15_000 }).toBe(KEYS);
    await expect(notice(page)).toHaveCount(0);
  } finally {
    await leg.end();
  }
});
