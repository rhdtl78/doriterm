import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { EMPTY_VAULT, mergeVaults, type VaultDoc } from "./doc.ts";
import { MESH, type TestDevice, testDevice } from "./testing.ts";
import { type Act, often, read, save, settle, shared, upkeep, values, vaults } from "./testing-acts.ts";

afterEach(() => {
  setSystemTime();
});

const BOTH = ["sk-here", "sk-there"];

/** Three devices, and two keys saved for the same item on two machines that were apart. */
async function conflict(where: "one vault" | "two vaults") {
  const [laptop, phone, third] = [await testDevice(), await testDevice(), await testDevice()];
  const all = [laptop, phone, third];
  const among = (device: TestDevice, hours: number): Act => ({ device, members: all, hours });
  const act = (device: TestDevice, hours: number): Act => ({ device, members: [laptop, phone], hours, gone: third });
  const start = async (first: TestDevice): Promise<VaultDoc> => {
    let doc = await upkeep(EMPTY_VAULT, among(first, 0));
    // oxlint-disable-next-line no-await-in-loop -- one device after the other
    for (const device of [...all, ...all]) doc = await upkeep(doc, among(device, 0));
    return doc;
  };
  const one = await start(laptop);
  const other = where === "one vault" ? one : await start(phone);
  const here = await save(one, among(laptop, 1), "sk-here");
  const there = await save(other, among(phone, 1), "sk-there");
  const doc = mergeVaults(here, there, MESH);
  expect(await values(doc, among(laptop, 1))).toEqual(BOTH);
  return { laptop, phone, third, all, doc, among, act };
}

for (const where of ["one vault", "two vaults"] as const)
  describe(`two keys saved apart for the same item, in ${where}, both stay`, () => {
    test("through ten rounds of maintenance on each device, and every device shows the same one", () =>
      often(async () => {
        const { all, doc: start, among } = await conflict(where);
        let doc = start;
        for (let round = 0; round < 10; round += 1)
          // oxlint-disable-next-line no-await-in-loop -- one device after the other
          for (const device of all) doc = await upkeep(doc, among(device, 2 + round));
        const shown: unknown[] = [];
        for (const device of all) {
          // oxlint-disable-next-line no-await-in-loop -- as above
          expect(await values(doc, among(device, 12))).toEqual(BOTH);
          // oxlint-disable-next-line no-await-in-loop -- as above
          shown.push(await read(doc, among(device, 12)));
        }
        expect(new Set(shown).size).toBe(1);
      }));

    test("through a removal and the new vault that follows it", () =>
      often(async () => {
        const { laptop, phone, doc: start, act } = await conflict(where);
        const acts = [act(phone, 2), act(laptop, 2)];
        const doc = await settle(start, acts);
        if (where === "one vault") expect(vaults(doc)).toBe(1);
        for (const each of acts)
          // oxlint-disable-next-line no-await-in-loop -- one device after the other
          expect(await values(doc, each)).toEqual(BOTH);
      }));

    test("when a device starts again with nothing in its memory", () =>
      often(async () => {
        const { laptop, phone, doc: start, among } = await conflict(where);
        const { ledger, memory, strangers, pins } = await testDevice();
        const again = { ...phone, ledger, memory, strangers, pins };
        const doc = await settle(start, [among(again, 2), among(laptop, 2)]);
        expect(await values(doc, among(again, 2))).toEqual(BOTH);
      }));

    test("when another item is saved", () =>
      often(async () => {
        const { laptop, phone, doc: start, among } = await conflict(where);
        const doc = await settle(await save(start, among(laptop, 2), "sk-other", "other"), [among(phone, 3)]);
        expect(await values(doc, among(phone, 3))).toEqual(BOTH);
      }));

    test("until a new key is saved for that item: it alone is left, on every device and from every copy", () =>
      often(async () => {
        const { all, third, doc: start, among } = await conflict(where);
        const met = await settle(
          start,
          all.map((device) => among(device, 2)),
        );
        const saved = await save(met, among(third, 3), "sk-next");
        const doc = await settle(
          mergeVaults(start, saved, MESH),
          all.map((device) => among(device, 4)),
        );
        for (const device of all) {
          // oxlint-disable-next-line no-await-in-loop -- one device after the other
          expect(await values(doc, among(device, 4))).toEqual(["sk-next"]);
          // oxlint-disable-next-line no-await-in-loop -- as above
          expect(await read(doc, among(device, 4))).toBe("sk-next");
        }
      }));
  });

test("of two keys saved apart in one vault the one saved over more often is shown", () =>
  often(async () => {
    const { laptop, phone, doc: start, among } = await shared();
    const twice = await save(await save(start, among(laptop, 1), "sk-1"), among(laptop, 2), "sk-2");
    const once = await save(start, among(phone, 3), "sk-3");
    const acts = [among(laptop, 4), among(phone, 4)];
    const doc = await settle(mergeVaults(twice, once, MESH), acts);
    expect(await values(doc, among(phone, 4))).toEqual(["sk-2", "sk-3"]);
    for (const each of acts)
      // oxlint-disable-next-line no-await-in-loop -- one device after the other
      expect(await read(doc, each)).toBe("sk-2");
  }));

test("a save leaves only the new key although the clock of the device that saves is behind", async () => {
  const { laptop, phone, doc: start, among } = await shared(2);
  expect(await values(await save(start, among(phone, 0), "sk-next"), among(laptop, 3))).toEqual(["sk-next"]);
});
