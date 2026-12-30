import { isHostFull, RelayCloseError } from "@doriface/relay-client";
import type { Close } from "./close-frames.ts";

const RATE_LIMITED = 4429;
const isFull = (close: Close): boolean => isHostFull(new RelayCloseError(close.code, close.reason));

/** The closes with 4429, told apart by their reason: the relay limiting this address, or a dialed host that was full. */
export function refusals(closes: readonly Close[]): {
  readonly limited: readonly Close[];
  readonly full: readonly Close[];
} {
  const refused = closes.filter((close) => close.code === RATE_LIMITED);
  return { limited: refused.filter((close) => !isFull(close)), full: refused.filter(isFull) };
}
