import { useSyncExternalStore } from "react";

/** The waiting joins an open dialog asks about, by nonce: the card over the workspace would stand behind it. */
let asked: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function set(next: ReadonlySet<string>): void {
  asked = next;
  for (const listener of listeners) listener();
}

/** A dialog asks about this join until the returned call. */
export function askInDialog(nonce: string): () => void {
  set(new Set([...asked, nonce]));
  return () => set(new Set([...asked].filter((each) => each !== nonce)));
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const current = (): ReadonlySet<string> => asked;

export const useAskedInDialog = (): ReadonlySet<string> => useSyncExternalStore(subscribe, current, current);
