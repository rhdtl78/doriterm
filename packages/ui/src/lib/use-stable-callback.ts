import { useCallback } from "react";
import { useCommittedRef } from "./use-committed-ref.ts";

/**
 * A function that stays the same object for the life of the component and calls the latest committed `callback`: for a
 * context or memo that would otherwise change whenever the callback's own inputs do (#2086).
 */
export function useStableCallback<A extends unknown[], R>(callback: (...args: A) => R): (...args: A) => R {
  const latest = useCommittedRef(callback);
  return useCallback((...args: A) => latest.current(...args), [latest]);
}
