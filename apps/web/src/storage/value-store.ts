import { useSyncExternalStore } from "react";
import { Listeners } from "./listeners.ts";

/** One value, and who hears of its changes. */
export class ValueStore<T> {
  #value: T;
  readonly #listeners = new Listeners();

  constructor(initial: T) {
    this.#value = initial;
  }

  get value(): T {
    return this.#value;
  }

  readonly subscribe = this.#listeners.subscribe;

  /** Tells every listener, unless the value is the one already held. */
  set(value: T): void {
    if (value === this.#value) return;
    this.#value = value;
    this.#listeners.notify();
  }
}

/** The store's value, drawn again as it changes. */
export function useValue<T>(store: Pick<ValueStore<T>, "value" | "subscribe">): T {
  const read = (): T => store.value;
  return useSyncExternalStore(store.subscribe, read, read);
}
