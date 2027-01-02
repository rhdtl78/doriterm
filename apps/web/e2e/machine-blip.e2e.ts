// #904: a mesh line that drops and comes back within the grace never reads offline, nor do the tabs on its machine; a
// machine that is really gone reads offline once the grace ends, never before.
import { OFFLINE_GRACE_MS } from "../src/roster/machine-grace.ts";
import { agentRow, endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { MACHINE_NAME } from "./machine.ts";
import { flips, recordFlips } from "./machine-flips.ts";
import {
  blip,
  machineRow,
  machineState,
  linesDialed,
  OFFLINE_BOUND_MS,
  reconnect,
  redialedSince,
  slowDials,
  switchOn,
  switchTo,
  OFFLINE_TEST_TIMEOUT_MS,
} from "./machine-switch.ts";

/**
 * The longest a host refuses a member's line after a relay blip: its settle (DIAL_LIMITS.settleMaxMs, 20 s), then the
 * first probe of a member whose dial met a 4404 while it was reconnecting too (DIAL_LIMITS.probeFirstMs, 30 s). hc's
 * own redial then lands the line about 62 s after the drop, as measured on a real blip (#904).
 */
const HOST_WORST_REFUSAL_MS = 20_000 + 30_000;

test.describe("a machine whose line blips (#904)", () => {
  let address = "";
  test.beforeEach(() => {
    address = startAgent("machine", "crunch", "working");
  });
  test.afterEach(() => {
    reconnect();
    endAgent("machine", address);
  });

  test("a relay uplink drop with the host's settle and an hc redial flip neither the machine nor its tab", async ({
    page,
  }) => {
    test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
    await page.goto("/");
    await expect(machineRow(page)).toContainText(/connected\s*1/, { timeout: 20_000 });
    await agentRow(page, "crunch", true).click();
    const terminal = `${MACHINE_NAME}/${address}`;
    await expect(page.locator(`[data-terminal="${terminal}"]`)).toBeVisible({ timeout: 15_000 });
    await recordFlips(page, MACHINE_NAME, terminal);

    // A line that hc redials at once: the drop alone, over a dial as slow as a loaded runner's. The next blip must find
    // hc's redial landed and no dial still on its way: one still dialing then gets past the refusal and lands anyway.
    // hc's state is no sign of it: it reads connected all through a drop it redials (#1518).
    slowDials();
    const dialed = linesDialed();
    await blip(0);
    await expect.poll(() => redialedSince(dialed), { timeout: 30_000 }).toBe(true);
    // redialedSince is a moment's reading, and the switch stays slow until the next blip writes it: put it back to fast
    // now, so a dial hc starts after the poll passed cannot sleep and land past the refusal below (#2065).
    switchOn();
    await expect.poll(machineState, { timeout: 15_000 }).toBe("connected");

    // A relay uplink drop at its worst: every line ends, and the host refuses this one for its settle and one probe.
    // hc reads the machine unreachable through it (several of the page's machine.list reads), then its redial lands the
    // line.
    const settled = blip(HOST_WORST_REFUSAL_MS);
    await expect.poll(machineState, { timeout: 5_000 }).toBe("unreachable");
    await settled;
    await expect.poll(machineState, { timeout: OFFLINE_GRACE_MS }).toBe("connected");
    expect(await flips(page)).toEqual([]);
    await expect(agentRow(page.getByRole("region", { name: "Working" }), "crunch", true)).toBeVisible();
  });

  test("a machine that is really gone reads offline, with its tab, once the grace ends and not before", async ({
    page,
  }) => {
    test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
    await page.goto("/");
    await expect(machineRow(page)).toContainText(/connected\s*1/, { timeout: 20_000 });
    await agentRow(page, "crunch", true).click();
    const terminal = `${MACHINE_NAME}/${address}`;
    await expect(page.locator(`[data-terminal="${terminal}"]`)).toBeVisible({ timeout: 15_000 });
    switchTo("drop");
    const dropped = Date.now();
    await expect.poll(machineState, { timeout: 5_000 }).toBe("unreachable");
    await expect(machineRow(page)).toContainText("offline", { timeout: OFFLINE_BOUND_MS });
    // The page counts the grace from hc's own drop time, moved back at most one 10 s read, so it never ends early.
    expect(Date.now() - dropped).toBeGreaterThanOrEqual(OFFLINE_GRACE_MS - 10_000);
    // The terminal keeps the screen it had (nothing a person can do brings the machine back sooner), and the status bar
    // says the machine is offline, outside it (#2033).
    await expect(page.locator(`[data-terminal="${terminal}"]`)).toBeVisible();
    await expect(page.locator("[data-machine-offline]")).toContainText(`${MACHINE_NAME} is offline`);
  });
});
