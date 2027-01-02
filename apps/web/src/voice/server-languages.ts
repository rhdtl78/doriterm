import { StoredValue, useValue } from "../storage/value-store.ts";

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
class ServerLanguages extends StoredValue<readonly string[]> {
  constructor() {
    super(SERVER_LANGUAGES_KEY, parseServerLanguages, JSON.stringify);
  }
  has(lang: string): boolean {
    return this.value.includes(lang);
  }
  allow(lang: string): void {
    if (!this.has(lang)) this.set([...this.value, lang]);
  }
  /** Ask again before the next dictation in `lang` goes to Apple's servers. */
  revoke(lang: string): void {
    if (this.has(lang)) this.set(this.value.filter((tag) => tag !== lang));
  }
}

export const serverLanguages = new ServerLanguages();

export const useServerLanguages = (): readonly string[] => useValue(serverLanguages);
