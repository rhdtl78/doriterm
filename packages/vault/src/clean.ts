import type { Envelope } from "typevault/core";
import { type Generation, notCarried, signedUnder } from "./carried.ts";
import type { VaultDoc } from "./doc.ts";
import { readDevice, readTier, readWrap, recordId, type SignedRecord, type SignedWrap } from "./records.ts";

type KeptTier = Generation & { readonly record: SignedRecord };

/** The most generations of one signer a merge keeps, so that one signer cannot grow the tier set. */
export const MOST_PER_SIGNER = 3;

/** Per signer, its newest generation (ties: the lower record id), and the next ones it has not carried on whole. */
function keptPerSigner(doc: VaultDoc, mesh: string): ReadonlyMap<string, KeptTier> {
  const bySigner = new Map<string, KeptTier[]>();
  for (const [id, record] of Object.entries(doc.tiers)) {
    const body = readTier(record, mesh);
    if (body === undefined || recordId(record) !== id) continue;
    const tier: KeptTier = { ...body, id, record };
    const tiers = bySigner.get(body.by);
    if (tiers === undefined) bySigner.set(body.by, [tier]);
    else tiers.push(tier);
  }
  const kept = new Map<string, KeptTier>();
  for (const tiers of bySigner.values()) {
    const [newest, ...others] = tiers.toSorted((a, b) => b.gen - a.gen || (a.id < b.id ? -1 : 1));
    if (newest === undefined) continue;
    kept.set(newest.id, newest);
    const open = others.filter((tier) => notCarried(doc, tier, newest).length > 0);
    for (const tier of open.slice(0, MOST_PER_SIGNER - 1)) kept.set(tier.id, tier);
  }
  return kept;
}

const keepWhere = <T>(record: Readonly<Record<string, T>>, keep: (key: string, item: T) => boolean) =>
  Object.fromEntries(Object.entries(record).filter(([key, item]) => keep(key, item)));

const nonEmpty = <T>(record: Readonly<Record<string, Readonly<Record<string, T>>>>) =>
  keepWhere(record, (_key, inner) => Object.keys(inner).length > 0);

/**
 * Drops everything that is not what it claims, using signatures only (no membership, no clock): device records not
 * signed by the member they are filed under, tier records not filed under their id, wraps not signed by the signer they
 * are filed under for that tier and holder, envelopes not signed by the tier key they are filed under. Membership is a
 * reader's view and may lag, so it never decides what is deleted here.
 */
export function cleanVault(doc: VaultDoc, mesh: string): VaultDoc {
  const tiers = keptPerSigner(doc, mesh);
  const wraps = Object.fromEntries(
    Object.entries(doc.wraps)
      .filter(([tier]) => tiers.has(tier))
      .map(([tier, holders]) => {
        const kept = Object.fromEntries(
          Object.entries(holders).map(([holder, signers]) => [
            holder,
            keepWhere<SignedWrap>(signers, (by, stored) => readWrap(stored, mesh, { tier, holder, by }) !== undefined),
          ]),
        );
        return [tier, nonEmpty(kept)];
      }),
  );
  const entries = Object.fromEntries(
    Object.entries(doc.entries).map(([id, byTier]) => [
      id,
      keepWhere<Envelope>(byTier, (tierId, envelope) => {
        const tier = tiers.get(tierId);
        return tier !== undefined && signedUnder(tier, id, envelope);
      }),
    ]),
  );
  return {
    v: 1,
    devices: keepWhere(doc.devices, (signPub, record) => readDevice(record, mesh)?.signPub === signPub),
    tiers: Object.fromEntries([...tiers.values()].map((tier) => [tier.id, tier.record])),
    wraps: nonEmpty(wraps),
    entries: nonEmpty(entries),
  };
}
