import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

/** One lazy chunk of the app; a 404 for it is what a page opened during a deploy meets. */
const MISSING_ASSET = /\/assets\/consent-gate-[\w-]+\.js$/;
const WAITING = { name: "Loading a new version", exact: true };
const STOPPED = "Doriterm stopped drawing";

/** Watches every page of the tab, so a crash screen that flickers before a reload is recorded as well. */
async function watchForCrash(page: Page): Promise<void> {
  await page.addInitScript((stopped: string) => {
    new MutationObserver(() => {
      if ((document.body?.innerText ?? "").includes(stopped)) sessionStorage.setItem("e2e.chunk-crash-seen", "1");
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, STOPPED);
}

const crashSeen = (page: Page): Promise<string | null> =>
  page.evaluate(() => sessionStorage.getItem("e2e.chunk-crash-seen"));

test("a file still missing after the first reload waits for the new version, and the app appears when it is served (#4995)", async ({
  page,
}) => {
  await watchForCrash(page);
  let missing = true;
  await page.route(MISSING_ASSET, (route) =>
    missing ? route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" }) : route.continue(),
  );
  await page.goto("/", { waitUntil: "commit" });

  // The first failure reloads at once. The reload meets the same missing file, and the page waits instead of crashing.
  await expect(page.getByRole("status", WAITING)).toBeVisible();
  await expect(page.getByText(STOPPED)).toHaveCount(0);
  expect(await crashSeen(page)).toBeNull();

  missing = false;
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("status", WAITING)).toHaveCount(0);
  expect(await crashSeen(page)).toBeNull();
});

test("a file that never comes back shows the crash screen after the limit, without reloading on (#4995)", async ({
  page,
}) => {
  // The limit is read from the page's window; the spec shortens it so it does not wait 90 real seconds.
  await page.addInitScript(() => Reflect.set(globalThis, "__dorifaceChunkRecoveryMs", 3_000));
  let requests = 0;
  await page.route(MISSING_ASSET, (route) => {
    requests += 1;
    return route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
  });
  await page.goto("/", { waitUntil: "commit" });

  await expect(page.getByRole("status", WAITING)).toBeVisible();
  await expect(page.getByText(STOPPED)).toBeVisible();
  expect(requests).toBeLessThanOrEqual(8);
});

test("a route's own chunk missing waits for the new version too, and the route opens when it is served (#4995)", async ({
  page,
}) => {
  await watchForCrash(page);
  let missing = true;
  await page.route(/\/assets\/pair-route-[\w-]+\.js$/, (route) =>
    missing ? route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" }) : route.continue(),
  );
  await page.goto("/pair", { waitUntil: "commit" });

  await expect(page.getByRole("status", WAITING)).toBeVisible();
  await expect(page.getByText(STOPPED)).toHaveCount(0);
  missing = false;
  await expect(page.getByRole("heading", { name: "Join a mesh" })).toBeVisible({ timeout: 20_000 });
  expect(await crashSeen(page)).toBeNull();
});
