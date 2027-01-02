import { TAKEN_FOR_MS } from "@doriface/protocol";

/** How old the keys were that a host took lately. Keeps only those that no later one was older than. */
export class TakenKeys {
  readonly #keys: { readonly at: number; readonly ageMs: number }[] = [];

  took(at: number, ageMs: number): void {
    while ((this.#keys.at(-1)?.ageMs ?? Number.POSITIVE_INFINITY) <= ageMs) this.#keys.pop();
    this.#keys.push({ at, ageMs });
  }

  /** The greatest age of a key taken within TAKEN_FOR_MS; 0 without one, or when none was old. */
  oldest(now: number): number {
    while ((this.#keys[0]?.at ?? now) < now - TAKEN_FOR_MS) this.#keys.shift();
    return Math.max(0, this.#keys[0]?.ageMs ?? 0);
  }
}
