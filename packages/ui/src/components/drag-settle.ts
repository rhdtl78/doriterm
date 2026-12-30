import { type Dispatch, type SetStateAction, useEffect, useState } from "react";

/** How long a dropped tab or row eases into its slot. */
const SETTLE_MS = 200;

/** The dropped (or cancelled) tab or row easing from where it was let go into its slot. */
export interface Settle {
  readonly id: string;
  readonly offset: number;
  readonly running: boolean;
}

/** The settle under way: first drawn at the drop offset with no transition, then moved to its slot in the next frame. */
export function useSettle(): readonly [Settle | null, Dispatch<SetStateAction<Settle | null>>] {
  const [settle, setSettle] = useState<Settle | null>(null);
  useEffect(() => {
    if (settle === null) return;
    if (!settle.running) {
      const frame = window.requestAnimationFrame(() =>
        setSettle((current) => (current === settle ? { ...current, running: true } : current)),
      );
      return () => window.cancelAnimationFrame(frame);
    }
    const timer = window.setTimeout(() => setSettle((current) => (current === settle ? null : current)), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [settle]);
  return [settle, setSettle];
}
