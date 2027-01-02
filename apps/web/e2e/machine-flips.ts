import type { Page } from "@playwright/test";

/**
 * Records, from now on, every moment the page shows the machine or its tab as anything but up: the machine's row in any
 * state but connected or reconnecting, an Offline agents group, or the tab's terminal view gone. A MutationObserver sees each change as
 * it renders, so a flip shorter than any poll is recorded too.
 */
export async function recordFlips(page: Page, machine: string, terminal: string): Promise<void> {
  await page.evaluate(
    ([name, address]) => {
      const flips: string[] = [];
      const check = (): void => {
        const row = document.querySelector(`[data-machine-header="${name}"]`)?.getAttribute("title") ?? "no row";
        if (row !== `${name}, connected` && row !== `${name}, reconnecting`) flips.push(`row: ${row}`);
        for (const group of document.querySelectorAll("section[aria-labelledby]")) {
          const title = document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent ?? "";
          if (title.trim().startsWith("Offline")) flips.push(`group: ${title.trim()}`);
        }
        if (document.querySelector(`[data-terminal="${address}"]`) === null) flips.push("tab: terminal view gone");
      };
      check();
      new MutationObserver(check).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      Object.assign(window, { flips });
    },
    [machine, terminal] as const,
  );
}

export const flips = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...new Set((window as unknown as { flips: string[] }).flips)]);
