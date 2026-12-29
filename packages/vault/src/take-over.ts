import { notCarried } from "./carried.ts";
import type { VaultContext } from "./context.ts";
import type { VaultDoc } from "./doc.ts";
import { entryMark, live, type Opened, openEvery, reseal } from "./entries.ts";
import type { TierHandle } from "./keyholder.ts";
import { readTier } from "./records.ts";
import { asResolved, memberWraps, openTier, type ResolvedTier } from "./resolve.ts";

type Elsewhere = { readonly tier: ResolvedTier; readonly items: readonly Opened[] };

/** What this device can open in the members' other vaults and the current one does not carry, the highest vault first. */
export async function elsewhere(
  doc: VaultDoc,
  ctx: VaultContext,
  current: ResolvedTier,
): Promise<readonly Elsewhere[]> {
  const others = Object.entries(doc.tiers)
    .flatMap(([id, record]) => {
      const body = readTier(record, ctx.mesh);
      return body === undefined || id === current.id || !ctx.members.has(body.by) ? [] : [asResolved({ ...body, id })];
    })
    .toSorted((a, b) => b.gen - a.gen || (a.id < b.id ? -1 : 1));
  const found = await Promise.all(
    others.map(async (tier) => {
      const open = new Set(notCarried(doc, tier, current).map(({ id }) => id));
      const handle = open.size === 0 ? undefined : await openTier(doc, ctx, tier);
      if (handle === undefined) return [];
      return [{ tier, items: (await openEvery(doc, tier, handle)).filter(({ envelope }) => open.has(envelope.id)) }];
    }),
  );
  return found.flat();
}

/**
 * Brings into the current generation what only another one holds: every key under a name the current one does not know.
 * Where both know a name, nothing changes and all stay. What a device that is gone could have written is marked.
 */
export async function takeOver(
  doc: VaultDoc,
  ctx: VaultContext,
  current: ResolvedTier,
  handle: TierHandle,
): Promise<VaultDoc> {
  const others = await elsewhere(doc, ctx, current);
  if (others.length === 0) return doc;
  const known = new Set(live(await openEvery(doc, current, handle)).map(({ payload }) => payload.name));
  let next = doc;
  for (const { tier, items } of others) {
    const holders = [...memberWraps(doc, ctx, tier.id).keys(), ...ctx.memory.holders(tier.id)];
    const exposed = ctx.removed.size > 0 || holders.some((holder) => !ctx.members.has(holder));
    const kept = new Set(live(items));
    const brought = items.filter((item) => !kept.has(item) || !known.has(item.payload.name));
    for (const item of brought) {
      const { id, rev } = item.envelope;
      if (next.entries[id]?.[current.id] !== undefined || !ctx.ledger.allows(entryMark(id), rev)) continue;
      // oxlint-disable-next-line no-await-in-loop -- each entry is folded into the document in turn
      next = await reseal(next, ctx, { id: current.id, handle }, item, exposed);
      if (kept.has(item)) known.add(item.payload.name);
    }
  }
  return next;
}
