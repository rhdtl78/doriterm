import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { JsonValue } from "@doriface/protocol";
import { localKeyholder, parseVaultDoc } from "@doriface/vault";
import { fromBase64 } from "typevault/core";
import { type Machine, type Page, RealMesh, until } from "./real-mesh.test-support.ts";
import { loadVaultKey } from "./vault-key.ts";

setDefaultTimeout(90_000);

const soniox = (apiKey: string) => ({ apiKey, model: "stt-rt-v6", baseUrl: "https://api.soniox.com" });
const FIRST = "sk-made-up-1";

/** Every device in turn, until each has seen what the others wrote. */
async function everyoneSyncs(pages: readonly Page[]): Promise<void> {
  for (const page of [...pages, ...pages, ...pages]) {
    // oxlint-disable-next-line no-await-in-loop -- one device after the other
    await page.vault.sync();
  }
}
const keysOn = (pages: readonly Page[]) =>
  Promise.all(pages.map(async (page) => (await page.vault.sonioxKey())?.apiKey));
const generations = (vault: JsonValue): readonly string[] => Object.keys(parseVaultDoc(vault).tiers);

/**
 * Three machines, a laptop and a phone, and one key that every core holds. A second phone was removed, so the vault is at
 * its second generation. Then one machine goes off, and the other two lose their vault.
 */
async function oneIsAway() {
  const mesh = new RealMesh();
  meshes.push(mesh);
  const one = await mesh.machine("one");
  const two = await mesh.machine("two");
  const away = await mesh.machine("away");
  await mesh.join(two, one);
  await mesh.join(away, one);
  const laptop = await mesh.page("laptop", one);
  const phone = await mesh.page("phone", one);
  const second = await mesh.page("second-phone", one);
  await laptop.refresh();
  await phone.refresh();
  await until("the first machine reaches both others", async () => (await one.lines()) === 2);
  await laptop.vault.saveSoniox(soniox(FIRST));
  await everyoneSyncs([laptop, phone, second]);
  await one.control({ op: "mesh-revoke", member: second.hostId, compromised: false, yes: true });
  second.close();
  await laptop.refresh();
  await phone.refresh();
  await everyoneSyncs([laptop, phone]);
  expect(await keysOn([laptop, phone])).toEqual([FIRST, FIRST]);
  await away.stop();
  await until("the first machine has lost its line to it", async () => (await one.lines()) === 1);
  await one.loseVault();
  await two.loseVault();
  const kept = await away.vault();
  expect(generations(kept)).toHaveLength(1);
  const comesBack = async (): Promise<void> => {
    await away.start();
    await until("the first machine reaches both others again", async () => (await one.lines()) === 2);
  };
  return { mesh, one, machines: [one, two, away] as readonly Machine[], laptop, phone, kept, comesBack };
}

const meshes: RealMesh[] = [];
afterAll(async () => {
  await Promise.all(meshes.map((mesh) => mesh.stop()));
});

describe("a machine that goes off between the read and the write", () => {
  test("leaves the key on every device, and the generation that follows a removal comes with the next round", async () => {
    const mesh = new RealMesh();
    meshes.push(mesh);
    const one = await mesh.machine("alone");
    const laptop = await mesh.page("laptop", one);
    const phone = await mesh.page("phone", one);
    const second = await mesh.page("second-phone", one);
    await laptop.refresh();
    await phone.refresh();
    await laptop.vault.saveSoniox(soniox(FIRST));
    await everyoneSyncs([laptop, phone, second]);
    await one.control({ op: "mesh-revoke", member: second.hostId, compromised: false, yes: true });
    second.close();
    await laptop.refresh();
    await phone.refresh();
    const before = await one.vault();
    laptop.betweenReadAndWrite = () => one.stop();
    await laptop.vault.sync();
    expect(await one.vault()).toEqual(before);

    await one.start();
    await laptop.goTo(one);
    await phone.goTo(one);
    await laptop.vault.sync();
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe(FIRST);
    await everyoneSyncs([laptop, phone]);
    expect(await keysOn([laptop, phone])).toEqual([FIRST, FIRST]);
    expect(generations(await one.vault())).not.toEqual(generations(before));
  });
});

/** Every key this page can open in what a core holds, a replaced one not. */
async function keysIn(vault: JsonValue, page: Page): Promise<readonly string[]> {
  const doc = parseVaultDoc(vault);
  const key = localKeyholder(await loadVaultKey(page.storage, crypto.subtle));
  const found: string[] = [];
  for (const [id, record] of Object.entries(doc.tiers)) {
    const body: { gen: number; recipient: string; signPublic: string } = JSON.parse(record.body);
    const wraps = Object.values(doc.wraps[id] ?? {}).flatMap((signers) => Object.values(signers));
    for (const { wrap } of wraps) {
      // oxlint-disable-next-line no-await-in-loop -- each wrap in turn
      const handle = await key.unwrap(fromBase64(wrap), body.gen, body);
      for (const byTier of handle === undefined ? [] : Object.values(doc.entries)) {
        const item = byTier[id];
        // oxlint-disable-next-line no-await-in-loop -- each entry in turn
        const value = item === undefined ? undefined : (await handle?.open(item))?.fields["$default"]?.value;
        if (typeof value === "string") found.push(value);
      }
    }
  }
  return [...new Set(found)].toSorted();
}

describe("two keys saved on two machines that were apart", () => {
  test("are both in every core once the machines meet, and the next key that is saved replaces both", async () => {
    const mesh = new RealMesh();
    meshes.push(mesh);
    const [one, two] = [await mesh.machine("one"), await mesh.machine("two")];
    await mesh.join(two, one);
    const laptop = await mesh.page("laptop", one);
    const phone = await mesh.page("phone", one);
    const pages = [laptop, phone];
    await Promise.all(pages.map((page) => page.refresh()));
    await until("the machines reach each other", async () => (await one.lines()) === 1 && (await two.lines()) === 1);
    await laptop.vault.saveSoniox(soniox(FIRST));
    await everyoneSyncs(pages);
    expect(await keysOn(pages)).toEqual([FIRST, FIRST]);

    await two.stop();
    await until("the first has lost its line", async () => (await one.lines()) === 0);
    await laptop.vault.saveSoniox(soniox("sk-made-up-here"));
    await one.stop();
    await two.start();
    await phone.goTo(two);
    await until("the second has lost its line", async () => (await two.lines()) === 0);
    await phone.vault.saveSoniox(soniox("sk-made-up-there"));

    await one.start();
    await until("they have met again", async () => (await one.lines()) === 1 && (await two.lines()) === 1);
    await laptop.goTo(one);
    await everyoneSyncs(pages);
    const both = ["sk-made-up-here", "sk-made-up-there"];
    for (const machine of [one, two])
      for (const page of pages)
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        expect(await keysIn(await machine.vault(), page)).toEqual(both);
    expect(new Set(await keysOn(pages)).size).toBe(1);

    await laptop.vault.saveSoniox(soniox("sk-made-up-next"));
    await everyoneSyncs(pages);
    expect(await keysOn(pages)).toEqual(["sk-made-up-next", "sk-made-up-next"]);
    for (const machine of [one, two])
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      expect(await keysIn(await machine.vault(), phone)).toEqual(["sk-made-up-next"]);
  });
});

describe("a machine that comes back with the only vault that holds the key", () => {
  test("a key that only that machine holds is on every device and in every core again", async () => {
    const { machines, laptop, phone, comesBack } = await oneIsAway();
    // The devices only open the app while the machine is off.
    await everyoneSyncs([phone, laptop]);
    await comesBack();
    await everyoneSyncs([phone, laptop]);
    expect(await keysOn([laptop, phone])).toEqual([FIRST, FIRST]);
    const cores = await Promise.all(machines.map((machine) => machine.vault()));
    expect(cores).toEqual(machines.map(() => cores[0] ?? null));
  });
});
