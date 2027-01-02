import { expect, setSystemTime, test } from "bun:test";
import type { VaultContext } from "./context.ts";
import { EMPTY_VAULT, type VaultDoc } from "./doc.ts";
import { openEvery } from "./entries.ts";
import { localKeyholder } from "./keyholder.ts";
import { readTier } from "./records.ts";
import { asResolved, openTier } from "./resolve.ts";
import { contextOf, MESH, type TestDevice, testDevice } from "./testing.ts";
import { maintain, readEntry, resolveVault, writeEntry } from "./vault.ts";

const START = Date.parse("2026-11-24T00:00:00.000Z");

/** A device at so many hours after the start by its own clock, among these members. */
export interface Act {
  readonly device: TestDevice;
  readonly members: readonly TestDevice[];
  readonly hours: number;
  readonly gone?: TestDevice;
}
/** Sets the clock of the device that acts: the date in what it signs and the one it checks others against. */
export function contextAt({ device, members, hours, gone }: Act): VaultContext {
  const now = new Date(START + hours * 3_600_000);
  setSystemTime(now);
  const removed = new Set(gone === undefined ? [] : [gone.signPub]);
  return { ...contextOf(device, members), removed, now: () => now.toISOString() };
}
export const upkeep = (doc: VaultDoc, act: Act): Promise<VaultDoc> => maintain(doc, contextAt(act));
export async function save(doc: VaultDoc, act: Act, value: string, name = "soniox"): Promise<VaultDoc> {
  const ctx = contextAt(act);
  return writeEntry(await maintain(doc, ctx), ctx, name, { $default: { type: "secret", value } });
}
export async function read(doc: VaultDoc, act: Act, name = "soniox"): Promise<unknown> {
  const entry = await readEntry(doc, contextAt(act), name);
  return entry.kind === "open" ? entry.payload.fields["$default"]?.value : entry.kind;
}
export async function settle(doc: VaultDoc, acts: readonly Act[]): Promise<VaultDoc> {
  let next = doc;
  for (let round = 0; round < 8; round += 1) {
    const before = JSON.stringify(next);
    // oxlint-disable-next-line no-await-in-loop -- one device after the other
    for (const act of acts) next = await upkeep(next, act);
    if (JSON.stringify(next) === before) return next;
  }
  throw new Error("the devices never agree");
}
export async function readAll(doc: VaultDoc, acts: readonly Act[]): Promise<readonly unknown[]> {
  const out: unknown[] = [];
  // oxlint-disable-next-line no-await-in-loop -- each reads by its own clock
  for (const act of acts) out.push(await read(doc, act));
  return out;
}
/**
 * Each case draws new record ids, so it runs four times: none of them settles it by luck. Each run is a test of its own,
 * with the whole time a test has.
 */
export const testOften = (name: string, once: () => Promise<void>): void =>
  test.each([1, 2, 3, 4])(`${name} (draw %d)`, once);
export const vaults = (doc: VaultDoc): number => Object.keys(doc.tiers).length;

/** A vault that three devices open, saved at the given hour, and what each of the two that stay does later. */
export async function shared(savedAt = 0) {
  const [laptop, phone, third] = [await testDevice(), await testDevice(), await testDevice()];
  const all = [laptop, phone, third];
  let doc = await save(EMPTY_VAULT, { device: laptop, members: all, hours: savedAt }, "sk-live");
  for (const device of [phone, third, laptop, phone])
    // oxlint-disable-next-line no-await-in-loop -- one device after the other
    doc = await upkeep(doc, { device, members: all, hours: savedAt });
  for (const device of all)
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(await read(doc, { device, members: all, hours: savedAt })).toBe("sk-live");
  /** While all three are members. */
  const among = (device: TestDevice, hours: number): Act => ({ device, members: all, hours });
  /** Once the third one was removed. */
  const act = (device: TestDevice, hours: number): Act => ({ device, members: [laptop, phone], hours, gone: third });
  return { laptop, phone, third, doc, among, act };
}

/** The same device, except that it opens nothing sealed inside a generation. */
export function blind(device: TestDevice): TestDevice {
  const inner = localKeyholder(device.deviceKey);
  return {
    ...device,
    key: {
      ...inner,
      unwrap: async (wrap, gen, publicKey) => {
        const handle = await inner.unwrap(wrap, gen, publicKey);
        return handle === undefined ? undefined : { ...handle, open: async () => undefined };
      },
    },
  };
}
export const changed = (payload: string): string => (payload.startsWith("A") ? "B" : "A") + payload.slice(1);
/** The same copy with every entry's sealed bytes changed and their signatures left as they were. */
export const damaged = (doc: VaultDoc): VaultDoc => ({
  ...doc,
  entries: Object.fromEntries(
    Object.entries(doc.entries).map(([id, byTier]) => [
      id,
      Object.fromEntries(
        Object.entries(byTier).map(([tier, item]) => [tier, { ...item, payload: changed(item.payload) }]),
      ),
    ]),
  ),
});

/** Every value under the name that this device can open in any vault, a retired one not. */
export async function values(doc: VaultDoc, act: Act): Promise<readonly unknown[]> {
  const ctx = contextAt(act);
  const found = await Promise.all(
    Object.entries(doc.tiers).map(async ([id, record]) => {
      const body = readTier(record, MESH);
      if (body === undefined) return [];
      const tier = asResolved({ ...body, id });
      const handle = await openTier(doc, ctx, tier);
      return handle === undefined ? [] : openEvery(doc, tier, handle);
    }),
  );
  const kept = found.flat().filter(({ payload }) => payload.name === "soniox" && payload.tags.length === 0);
  return [...new Set(kept.map(({ payload }) => payload.fields["$default"]?.value))].toSorted();
}
type MakeAct = (device: TestDevice, hours: number) => Act;

/** How many entries the vault in use holds, replaced ones too. */
export const heldIn = (doc: VaultDoc, act: Act): number => {
  const id = resolveVault(doc, contextAt(act)).tier?.id ?? "";
  return Object.values(doc.entries).filter((byTier) => byTier[id] !== undefined).length;
};

/** A vault that a device starts with nothing at hand, at its second generation: the third device was removed since. */
export async function startedAnew(by: TestDevice, third: TestDevice, among: MakeAct, act: MakeAct): Promise<VaultDoc> {
  let doc = await upkeep(EMPTY_VAULT, among(by, 1));
  // oxlint-disable-next-line no-await-in-loop -- one device after the other
  for (const device of [third, by, third]) doc = await upkeep(doc, among(device, 1));
  doc = await upkeep(doc, act(by, 1));
  expect(resolveVault(doc, contextAt(act(by, 1))).tier?.gen).toBe(2);
  return doc;
}

/** The one entry of the vault in use sealed again in place, under its own id at the given revision. */
export async function sealedAgain(doc: VaultDoc, act: Act, rev: number, value: string): Promise<VaultDoc> {
  const ctx = contextAt(act);
  const { tier } = resolveVault(doc, ctx);
  const handle = tier === undefined ? undefined : await openTier(doc, ctx, tier);
  const [item] = tier === undefined || handle === undefined ? [] : await openEvery(doc, tier, handle);
  if (tier === undefined || handle === undefined || item === undefined) throw new Error("no entry to seal again");
  const payload = { ...item.payload, fields: { $default: { type: "secret", value } }, rotated: ctx.now() } as const;
  const { id } = item.envelope;
  const envelope = await handle.seal({ id, rev, at: ctx.now(), payload });
  return { ...doc, entries: { ...doc.entries, [id]: { ...doc.entries[id], [tier.id]: envelope } } };
}
