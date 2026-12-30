import { expect, type Page } from "@playwright/test";
import type { HcSocket } from "./hc-socket.ts";

// Wait for a real refused dial so the page has observed the lost link. Only
// advance the notice delay. The next connection and its replies stay real.
export async function dropUntilNotice(page: Page, link: HcSocket): Promise<void> {
  const before = link.refused();
  await link.drop(true);
  await expect.poll(link.refused).toBeGreaterThan(before);
  await page.clock.fastForward(10_000);
}
