import { useSyncExternalStore } from "react";
import { guardedLocalStorage } from "./guarded.ts";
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

/** A value this device remembers under `key`; storage that refuses the write keeps it for this session only. */
export class StoredValue<T> extends ValueStore<T> {
  readonly #key: string;
  readonly #write: (value: T) => string;

  constructor(key: string, read: (stored: string | null) => T, write: (value: T) => string = String) {
    super(read(guardedLocalStorage().getItem(key)));
    this.#key = key;
    this.#write = write;
  }

  override set(value: T): void {
    guardedLocalStorage().setItem(this.#key, this.#write(value));
    super.set(value);
  }
}

/** The store's value, drawn again as it changes. */
export function useValue<T>(store: Pick<ValueStore<T>, "value" | "subscribe">): T {
  const read = (): T => store.value;
  return useSyncExternalStore(store.subscribe, read, read);
}
