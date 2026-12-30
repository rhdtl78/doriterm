import { expect, type Page } from "@playwright/test";
import { OFFLINE_GRACE_MS } from "../src/roster/machine-grace.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineStateOf, STATE_BOUND_MS } from "./machine-switch.ts";

/**
 * For tests of the offline UI, after switching the line off. Wait for hc to observe
 * the actual disconnect before advancing just the page past its grace period.
 * The blip tests measure the duration itself and stay on real time.
 */
export async function elapseOfflineGrace(page: Page, name = MACHINE_NAME): Promise<void> {
  await expect.poll(() => machineStateOf(name), { timeout: STATE_BOUND_MS }).toBe("unreachable");
  await page.clock.fastForward(OFFLINE_GRACE_MS);
}
