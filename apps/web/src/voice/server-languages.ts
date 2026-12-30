import { useSyncExternalStore } from "react";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { Listeners } from "../storage/listeners.ts";

/**
 * The languages the person sent to Apple's servers in the macOS app, each after one yes (#3186's Settings keep their own
 * key, so this list is stored beside them rather than inside).
 */
export const SERVER_LANGUAGES_KEY = "doriface.voice.apple-servers";

export function parseServerLanguages(raw: string | null): readonly string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "[]");
  } catch (cause) {
    if (cause instanceof SyntaxError) return [];
    throw cause;
  }
  if (!Array.isArray(parsed)) return [];
  return [...new Set(parsed.filter((tag): tag is string => typeof tag === "string" && tag !== ""))];
}

/** The yes per language; refused storage keeps it for this session only, as the other voice settings do. */
class ServerLanguages {
  #value: readonly string[] = parseServerLanguages(guardedLocalStorage().getItem(SERVER_LANGUAGES_KEY));
  readonly #listeners = new Listeners();
  get value(): readonly string[] {
    return this.#value;
  }
  readonly subscribe = this.#listeners.subscribe;
  has(lang: string): boolean {
    return this.#value.includes(lang);
  }
  allow(lang: string): void {
    if (!this.has(lang)) this.#save([...this.#value, lang]);
  }
  /** Ask again before the next dictation in `lang` goes to Apple's servers. */
  revoke(lang: string): void {
    if (this.has(lang)) this.#save(this.#value.filter((tag) => tag !== lang));
  }
  #save(value: readonly string[]): void {
    this.#value = value;
    guardedLocalStorage().setItem(SERVER_LANGUAGES_KEY, JSON.stringify(value));
    this.#listeners.notify();
  }
}

export const serverLanguages = new ServerLanguages();

export function useServerLanguages(): readonly string[] {
  return useSyncExternalStore(serverLanguages.subscribe, () => serverLanguages.value);
}
