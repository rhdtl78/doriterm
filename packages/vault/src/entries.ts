import { bytesToHex } from "@noble/hashes/utils.js";
import { type Envelope, type EntryPayload, verifyEnvelope, type VerifyOptions } from "typevault/core";
import type { VaultContext } from "./context.ts";
import type { VaultDoc } from "./doc.ts";
import { stateFor, TIER, type TierHandle } from "./keyholder.ts";
import type { ResolvedTier } from "./resolve.ts";

export const entryMark = (id: string): string => `entry:${id}`;

export type Opened = { readonly envelope: Envelope; readonly payload: EntryPayload };

/** For what is carried on or written over: an entry whose writer's clock ran ahead counts, though not read yet. */
export const ANY_CLOCK = { ignoreClock: true } as const;

/** Every entry the tier's key signed that opens, with its payload, retired twins too. */
export async function openEvery(
  doc: VaultDoc,
  tier: ResolvedTier,
  handle: TierHandle,
  options: VerifyOptions = ANY_CLOCK,
): Promise<readonly Opened[]> {
  const state = stateFor(tier.gen, tier.publicKey);
  const current = Object.values(doc.entries).flatMap((byTier) => {
    const envelope = byTier[tier.id];
    return envelope !== undefined && verifyEnvelope(envelope, state, options) === undefined ? [envelope] : [];
  });
  const opened = await Promise.all(
    current.map(async (envelope) => ({ envelope, payload: await handle.open(envelope) })),
  );
  return opened.filter((item): item is Opened => item.payload !== undefined);
}

export const live = (items: readonly Opened[]): readonly Opened[] =>
  items.filter(({ payload }) => !payload.tags.includes(SUPERSEDED));

/**
 * Sealed tag on an entry retired in favour of a same-name twin. Two devices that write one new name from the same base
 * copy each mint an entry, and the merge (a ciphertext union with no key) keeps both; only a device that opens them can
 * see they share a name, so the duplicate is settled here, inside the sealed data, and nothing name-derived is stored.
 */
export const SUPERSEDED = "vault:superseded";

export const earlier = (a: Opened, b: Opened): Opened =>
  a.payload.created === b.payload.created
    ? a.envelope.id <= b.envelope.id
      ? a
      : b
    : a.payload.created < b.payload.created
      ? a
      : b;

/** The entry every device reads for `name` (first created, then lowest id), and the same-name twins it supersedes. */
export function named(items: readonly Opened[], name: string): { winner?: Opened; twins: readonly Opened[] } {
  const same = items.filter((item) => item.payload.name === name);
  if (same.length === 0) return { twins: [] };
  const winner = same.reduce(earlier);
  return { winner, twins: same.filter((item) => item !== winner) };
}

/**
 * An id for one saved value; a later save gets another one, so two values saved apart never share an id and both stay.
 * It begins with the revision counted down: of two that replaced the same value, the lower id is the higher revision.
 */
export function newEntryId(rev: number): string {
  const id = crypto.getRandomValues(new Uint8Array(16));
  new DataView(id.buffer).setUint32(0, 0xffffffff - Math.min(rev, 0xffffffff));
  return `${TIER}.${bytesToHex(id)}`;
}

export const withEntry = (doc: VaultDoc, tierId: string, envelope: Envelope): VaultDoc => ({
  ...doc,
  entries: { ...doc.entries, [envelope.id]: { ...doc.entries[envelope.id], [tierId]: envelope } },
});

/** `item` as the generation `to` holds it from now on: same id, next revision; marked when a device that is gone saw it. */
export async function reseal(
  doc: VaultDoc,
  ctx: VaultContext,
  to: { readonly id: string; readonly handle: TierHandle },
  { envelope, payload }: Opened,
  exposed: boolean,
): Promise<VaultDoc> {
  const flagged = exposed && Object.values(payload.fields).some((field) => field.type === "secret");
  const draft = {
    id: envelope.id,
    rev: envelope.rev + 1,
    at: ctx.now(),
    payload: { ...payload, ...(flagged ? { needsRotation: true } : {}) },
  };
  const sealed = await to.handle.seal(draft);
  ctx.ledger.accept(entryMark(envelope.id), draft.rev);
  return withEntry(doc, to.id, sealed);
}
