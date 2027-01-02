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
  // The jump is longer than the 45 s after which a page takes its own silent connection for dead: it drops that one and
  // dials again, every time. What a test presses before the new one is up is refused (#5711).
  let isBack = false;
  page.once("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      isBack ||= payload.toString("latin1").includes('"method":"terminal.list"');
    }),
  );
  await page.clock.fastForward(OFFLINE_GRACE_MS);
  await expect.poll(() => isBack, { message: "the page is connected again", timeout: STATE_BOUND_MS }).toBe(true);
}
