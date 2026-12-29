import { type Envelope, verifyEnvelope } from "typevault/core";
import type { VaultDoc } from "./doc.ts";
import { stateFor } from "./keyholder.ts";
import type { TierBody } from "./records.ts";

export type Generation = TierBody & { readonly id: string };

/** Whether the generation's own key signed this envelope, whatever its writer's clock said. */
export function signedUnder(tier: Generation, id: string, envelope: Envelope | undefined): envelope is Envelope {
  if (envelope === undefined || envelope.id !== id || envelope.gen !== tier.gen) return false;
  const state = stateFor(tier.gen, { recipient: tier.recipient, signPublic: tier.signPublic });
  return verifyEnvelope(envelope, state, { ignoreClock: true }) === undefined;
}

/** The entries of `older` that `newer` does not hold under the same id at a higher revision. Read without any key. */
export const notCarried = (doc: VaultDoc, older: Generation, newer: Generation): readonly Envelope[] =>
  Object.entries(doc.entries).flatMap(([id, byTier]) => {
    const [held, next] = [byTier[older.id], byTier[newer.id]];
    if (!signedUnder(older, id, held)) return [];
    return signedUnder(newer, id, next) && next.rev > held.rev ? [] : [held];
  });
