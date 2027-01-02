import { MESH_STATUS_DOC } from "@doriface/protocol";
import type { Page } from "@playwright/test";
import { coreDoc, setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineRow, OFFLINE_BOUND_MS, OFFLINE_TEST_TIMEOUT_MS, reconnect, switchTo } from "./machine-switch.ts";
import { resetMeshDocs } from "./mesh-reset.ts";
import { elapseOfflineGrace } from "./offline-grace.ts";

// #5414: a computer of the mesh whose line this core's host is still putting up says so in the sidebar. One that just
// joined had no row at all, and one that only waited read offline.
type Doc = { readonly members: readonly Readonly<Record<string, unknown>>[] } & Readonly<Record<string, unknown>>;

/** Writes what the host says of `name`, in place of what it said before; the host itself is on its relay. */
function say(name: string, over: Readonly<Record<string, unknown>>): void {
  const doc = Reflect.get(Object(coreDoc(MESH_STATUS_DOC)), "value") as Doc;
  const like = doc.members.find((member) => member["name"] === MACHINE_NAME);
  const others = doc.members.filter((member) => member["name"] !== name);
  const uplink = { state: "up", since: new Date().toISOString(), reason: null };
  const own = { ...like, name, localName: name, ...over };
  setCoreDoc(MESH_STATUS_DOC, { ...doc, uplink, members: [...others, own] });
}
const refused = (refusals: number) => ({
  line: "unreachable",
  gate: { kind: "offline", refusals, nextProbeAt: new Date(Date.now() + 60_000).toISOString() },
});
const sentence = (page: Page, name: string) =>
  page.getByText(`Connecting to ${name}. This can take up to two minutes.`);

test.afterEach(() => resetMeshDocs({ open: false }));

for (const [size, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`${size}: a computer that just joined says that it is being connected, until it is there or tried only rarely`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    if (size === "phone")
      await page.getByRole("navigation").getByRole("button", { name: "Spaces", exact: true }).click();
    await expect(machineRow(page)).toBeVisible({ timeout: 20_000 });
    const fresh = { hostId: "fresh".padEnd(26, "a"), helloCoreId: null, line: "absent", gate: null };
    say("render-box", fresh);
    await expect(sentence(page, "render-box")).toBeVisible();
    await info.attach(`coming-${size}`, { body: await page.screenshot(), contentType: "image/png" });
    say("render-box", { ...fresh, gate: refused(4).gate });
    await expect(sentence(page, "render-box")).toHaveCount(0);
    say("render-box", fresh);
    await expect(sentence(page, "render-box")).toBeVisible();
    say("render-box", { ...fresh, line: "connected" });
    await expect(sentence(page, "render-box")).toHaveCount(0);
  });
}

test("a computer whose line dropped reads offline only once it is tried rarely", async ({ page }, info) => {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
  await page.clock.install();
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 20_000 });
  try {
    say(MACHINE_NAME, refused(2));
    switchTo("drop");
    await expect(sentence(page, MACHINE_NAME)).toHaveCount(0);
    await elapseOfflineGrace(page);
    await expect(sentence(page, MACHINE_NAME)).toBeVisible({ timeout: OFFLINE_BOUND_MS });
    await expect(machineRow(page)).toContainText("connecting");
    await info.attach("coming-listed", { body: await page.screenshot(), contentType: "image/png" });
    say(MACHINE_NAME, refused(4));
    await expect(machineRow(page)).toContainText("offline");
    await expect(sentence(page, MACHINE_NAME)).toHaveCount(0);
  } finally {
    reconnect();
  }
});
