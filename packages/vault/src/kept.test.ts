import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { RevisionLedger } from "typevault/core";
import { MOST_PER_SIGNER } from "./clean.ts";
import { EMPTY_VAULT, mergeVaults } from "./doc.ts";
import { MESH, type TestDevice, testDevice } from "./testing.ts";
import {
  type Act,
  blind,
  contextAt,
  damaged,
  heldIn,
  often,
  read,
  readAll,
  save,
  sealedAgain,
  settle,
  shared,
  startedAnew,
  upkeep,
  values,
  vaults,
} from "./testing-acts.ts";
import { readEntry, resolveVault } from "./vault.ts";

afterEach(() => {
  setSystemTime();
});

describe("a new generation leaves no key behind", () => {
  for (const [clock, savedAt, sealedAt] of [
    ["an hour behind the one that saved it", 1, 0],
    ["a day ahead of the one that saved it", 0, 24],
  ] as const)
    test(`when the clock of the device that seals it is ${clock}`, async () => {
      const { laptop, phone, doc: start, act } = await shared(savedAt);
      const sealed = await upkeep(start, act(phone, sealedAt));
      expect(resolveVault(sealed, contextAt(act(phone, sealedAt))).tier?.gen).toBe(2);
      expect(heldIn(sealed, act(phone, sealedAt))).toBe(1);
      const acts = [act(laptop, 25), act(phone, 25)];
      const doc = await settle(sealed, acts);
      expect(await readAll(doc, acts)).toEqual(["sk-live", "sk-live"]);
      expect(vaults(doc)).toBe(1);
    });

  for (const who of ["another device's", "its own"] as const)
    test(`when the device that seals it cannot open an entry of ${who} vault; that one goes once a device has read it`, async () => {
      const { laptop, phone, doc: start, act } = await shared();
      const [sealer, other] = who === "its own" ? [laptop, phone] : [phone, laptop];
      const sealed = mergeVaults(await upkeep(start, act(blind(sealer), 1)), EMPTY_VAULT, MESH);
      expect(vaults(sealed)).toBe(2);
      const acts = [act(other, 2), act(sealer, 2)];
      const doc = await settle(sealed, acts);
      expect(await readAll(doc, acts)).toEqual(["sk-live", "sk-live"]);
      expect(vaults(doc)).toBe(1);
    });

  test("when the only copy at hand is damaged and a machine brings an intact one back", async () => {
    const { laptop, phone, doc: start, act } = await shared();
    const sealed = await upkeep(mergeVaults(EMPTY_VAULT, damaged(start), MESH), act(phone, 1));
    const acts = [act(phone, 2), act(laptop, 2)];
    const doc = await settle(mergeVaults(start, sealed, MESH), acts);
    expect(await readAll(doc, acts)).toEqual(["sk-live", "sk-live"]);
    expect(vaults(doc)).toBe(1);
  });

  test("what the vault's own key did not sign does not keep an older one", async () => {
    const { phone, doc: start, act } = await shared();
    const [id, byTier] = Object.entries(start.entries)[0] ?? ["", {}];
    const [tier, envelope] = Object.entries(byTier)[0] ?? ["", undefined];
    if (envelope === undefined) throw new Error("no entry");
    const other = `${id.slice(0, -4)}ffff`;
    const planted = { ...start, entries: { ...start.entries, [other]: { [tier]: { ...envelope, id: other } } } };
    const doc = await settle(planted, [act(phone, 1)]);
    expect(vaults(doc)).toBe(1);
    expect(await read(doc, act(phone, 1))).toBe("sk-live");
  });

  test("with replaced keys in it the older one still goes", async () => {
    const { laptop, phone, doc: start, act, among } = await shared();
    const twice = await save(await save(start, among(phone, 1), "sk-second"), among(laptop, 2), "sk-third");
    const acts = [act(phone, 3), act(laptop, 3)];
    expect(heldIn(await upkeep(twice, act(phone, 3)), act(phone, 3))).toBe(3);
    const doc = await settle(twice, acts);
    expect(vaults(doc)).toBe(1);
    expect(await readAll(doc, acts)).toEqual(["sk-third", "sk-third"]);
  });
});

describe("a vault started while the one with the key was out of reach", () => {
  for (const who of ["the device that started the first one", "another device"] as const)
    test(`by ${who}: the key is in use again once a machine brings the first one back`, () =>
      often(async () => {
        const { laptop, phone, doc: start, among } = await shared();
        const starter = who === "another device" ? phone : laptop;
        const opened = await upkeep(EMPTY_VAULT, among(starter, 1));
        const acts = [among(starter, 2), among(starter === phone ? laptop : phone, 2)];
        const doc = await settle(mergeVaults(start, opened, MESH), acts);
        expect(await readAll(doc, acts)).toEqual(["sk-live", "sk-live"]);
      }));

  test("another name comes in marked for replacement when a removed device could write it; the same name stays as it is", () =>
    often(async () => {
      const { laptop, third, doc: start, among, act } = await shared();
      const written = await save(
        await save(start, among(third, 1), "sk-other", "other"),
        among(third, 1),
        "sk-removed",
      );
      const opened = await save(await startedAnew(laptop, third, among, act), act(laptop, 1), "sk-current");
      const doc = await settle(mergeVaults(written, opened, MESH), [act(laptop, 2)]);
      expect(await read(doc, act(laptop, 2))).toBe("sk-current");
      const other = await readEntry(doc, contextAt(act(laptop, 2)), "other");
      expect(other.kind === "open" && other.payload.needsRotation).toBe(true);
    }));

  test("of any number of vaults one signer fills, a merge keeps a fixed few, the same in any order", async () => {
    const laptop = await testDevice();
    const started = await Promise.all(
      Array.from({ length: 30 }, (_, at) =>
        save(
          EMPTY_VAULT,
          { device: { ...laptop, ledger: new RevisionLedger() }, members: [laptop], hours: 0 },
          "sk-made-up",
          `key-${String(at)}`,
        ),
      ),
    );
    const forward = started.reduce((all, one) => mergeVaults(all, one, MESH), EMPTY_VAULT);
    expect(vaults(forward)).toBe(MOST_PER_SIGNER);
    expect(started.reduceRight((all, one) => mergeVaults(all, one, MESH), EMPTY_VAULT)).toEqual(forward);
  });
});

describe("a key saved over another one", () => {
  test("replaces it although the clock of the device that saves is behind the one that saved before", async () => {
    const { laptop, phone, doc: start, among } = await shared(2);
    const doc = await save(start, among(phone, 0), "sk-next");
    expect(await readAll(doc, [among(laptop, 3), among(phone, 3)])).toEqual(["sk-next", "sk-next"]);
  });

  test("a device that has read the new key refuses an older copy", async () => {
    const { laptop, phone, doc: start, among } = await shared();
    const next = await save(start, among(laptop, 1), "sk-next");
    expect(await read(next, among(phone, 2))).toBe("sk-next");
    expect(await read(start, among(phone, 2))).toBe("rolled-back");
  });

  test("a device that has read only the last of three refuses every copy before it", async () => {
    const { laptop, phone, doc: start, among } = await shared();
    const copies = [start];
    for (const value of ["sk-1", "sk-2", "sk-3"])
      // oxlint-disable-next-line no-await-in-loop -- one save after the other
      copies.push(await save(copies.at(-1) ?? start, among(laptop, copies.length), value));
    expect(await read(copies.at(-1) ?? start, among(phone, 5))).toBe("sk-3");
    for (const copy of copies.slice(0, -1))
      // oxlint-disable-next-line no-await-in-loop -- each copy in turn
      expect(await read(copy, among(phone, 5))).toBe("rolled-back");
  });
});

const as = (device: TestDevice, members: readonly TestDevice[], hours: number): Act => ({ device, members, hours });

describe("what a later vault does not carry", () => {
  test("comes over, with what was replaced there, and the older vault goes", async () => {
    const { laptop, phone, third, doc: start, among, act } = await shared();
    const twice = await save(await save(start, among(laptop, 1), "sk-second"), among(laptop, 1), "sk-third");
    const opened = await startedAnew(phone, third, among, act);
    const acts = [act(phone, 2), act(laptop, 2)];
    const doc = await settle(mergeVaults(twice, opened, MESH), acts);
    expect(await readAll(doc, acts)).toEqual(["sk-third", "sk-third"]);
    expect(vaults(doc)).toBe(1);
  });

  test("comes over although the clock of the device that brings it is behind the one that saved it", async () => {
    const { laptop, phone, third, doc: start, among, act } = await shared(5);
    const opened = await startedAnew(phone, third, among, act);
    const doc = await settle(mergeVaults(start, opened, MESH), [act(phone, 2)]);
    expect(await read(doc, act(laptop, 6))).toBe("sk-live");
  });

  test("does not come over when this device knows that it was replaced", async () => {
    const { laptop, phone, third, doc: start, among, act } = await shared();
    const next = await save(start, among(laptop, 1), "sk-next");
    expect(await read(next, among(phone, 1))).toBe("sk-next");
    const opened = await startedAnew(phone, third, among, act);
    const doc = await settle(mergeVaults(start, opened, MESH), [act(phone, 2)]);
    expect(await read(doc, act(phone, 2))).toBe("missing");
  });

  test("does not come over from a vault whose signer this device does not know; it stays", async () => {
    const { laptop, phone, third } = await shared();
    const all = [laptop, phone, third];
    let other = await save(EMPTY_VAULT, as(third, all, 1), "sk-unknown");
    for (const device of [laptop, phone, third, laptop, phone])
      // oxlint-disable-next-line no-await-in-loop -- one device after the other
      other = await upkeep(other, as(device, all, 1));
    // The laptop's own wrap for the phone, as after the phone's key was sealed by both.
    const tier = Object.keys(other.tiers)[0] ?? "";
    const { [phone.signPub]: _sealed, ...rest } = other.wraps[tier] ?? {};
    other = await upkeep({ ...other, wraps: { [tier]: rest } }, as(laptop, all, 1));
    const known = [laptop, phone];
    const opened = await upkeep(await upkeep(EMPTY_VAULT, as(phone, known, 2)), as(laptop, known, 2));
    const doc = await upkeep(mergeVaults(other, opened, MESH), as(phone, known, 3));
    expect(await read(doc, as(phone, known, 3))).toBe("missing");
    expect(vaults(doc)).toBe(2);
  });

  test("stays where the same entry was saved again in the older vault", async () => {
    const { laptop, phone, doc: start, among, act } = await shared();
    const sealed = await upkeep(start, act(phone, 1));
    const [tier] = Object.keys(start.tiers);
    const again = await sealedAgain(start, among(laptop, 2), 3, "sk-again");
    const doc = await settle(mergeVaults(again, sealed, MESH), [act(phone, 3), act(laptop, 3)]);
    expect(Object.keys(doc.tiers)).toContain(tier ?? "none");
    expect(await values(doc, act(laptop, 3))).toEqual(["sk-again", "sk-live"]);
  });

  test("stays although somebody files the same entry under the later vault without its signature", async () => {
    const { laptop, third, doc: start, among, act } = await shared();
    const opened = await startedAnew(laptop, third, among, act);
    const later = resolveVault(opened, contextAt(act(laptop, 1))).tier?.id ?? "";
    const [id, byTier] = Object.entries(start.entries)[0] ?? ["", {}];
    const [envelope] = Object.values(byTier);
    if (envelope === undefined) throw new Error("no entry");
    const both = { ...start, tiers: { ...start.tiers, ...opened.tiers }, wraps: { ...start.wraps, ...opened.wraps } };
    const filed = { ...both, entries: { [id]: { ...byTier, [later]: { ...envelope, gen: 2, rev: 9 } } } };
    const doc = await settle(mergeVaults(filed, EMPTY_VAULT, MESH), [act(laptop, 2)]);
    expect(await read(doc, act(laptop, 2))).toBe("sk-live");
  });
});
