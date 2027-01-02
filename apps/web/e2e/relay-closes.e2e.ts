import { expect, type Page, test } from "@playwright/test";
import { type MeshHosts, startMeshHosts } from "./mesh-hosts.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";
import { WIRE_TERMS } from "./wire-terms.ts";

// The relay's own closes, not planted ones: 4404 for a host that is gone, 4408 for one that holds its uplink and says
// nothing. The twin of host-offline.e2e.ts (#2289).
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

let hosts: MeshHosts;
let page: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  hosts = await startMeshHosts({ strangers: true });
  page = await hosts.pairedPage(browser);
  await expect(terminals()).toBeVisible({ timeout: 60_000 });
});

test.afterAll(async () => {
  await page?.context().close();
  await hosts?.stop();
});

const terminals = () => page.getByRole("contentinfo").getByText(/^\d+ terminals?\b/);
const screen = () => page.getByRole("status").filter({ hasText: "Cannot reach your host" });

test("the host is gone: the relay's 4404 reads as plain words, and Try now brings the workspace back", async () => {
  await hosts.ask("STOP_INVITER", "STOPPED");
  await page.reload();
  await expect(screen()).toContainText(/isn't connected/, { timeout: 45_000 });
  await expect(screen()).not.toContainText(WIRE_TERMS);
  await hosts.ask("START_INVITER", "STARTED");
  await screen().getByRole("button", { name: "Try now" }).click();
  await expect(terminals()).toBeVisible({ timeout: 45_000 });
});

test("the host holds its line and says nothing: the relay's 4408 reads as plain words, and the workspace is back once the host answers", async () => {
  await hosts.ask("SILENCE_INVITER", "SILENCED");
  await page.reload();
  await expect(screen()).toContainText(/didn't answer in time/, { timeout: 45_000 });
  await expect(screen()).not.toContainText(WIRE_TERMS);
  // By itself the host finds its dead line after more than a minute.
  await hosts.ask("STOP_INVITER", "STOPPED");
  await hosts.ask("START_INVITER", "STARTED");
  await expect(terminals()).toBeVisible({ timeout: 45_000 });
});
