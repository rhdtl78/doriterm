/** Why a dictation did not start: a system setting, no on-device model, another session or prompt, or anything else. */
export const DICTATION_REFUSALS = [
  "mic-system",
  "speech-system",
  "device-mac",
  "mic-windows",
  "device-windows",
  "busy",
  "start-failed",
  "service",
] as const;
export type DictationRefusal = (typeof DICTATION_REFUSALS)[number];

/** `detail` comes with `start-failed` only: the native addon's own error message. */
export type DictationStartAnswer =
  { readonly session: number } | { readonly refused: DictationRefusal; readonly detail?: string };

export const MAX_START_DETAIL = 200;

/** Where macOS can recognize a language: on this Mac, only on Apple's servers (no on-device download), or nowhere. */
export const DICTATION_REACHES = ["device", "server", "none"] as const;
export type DictationReach = (typeof DICTATION_REACHES)[number];
export const isDictationReach = (value: unknown): value is DictationReach =>
  DICTATION_REACHES.some((known) => known === value);

/**
 * One event of a dictation session, as the system recognizer reports it. Never carries audio. An error's `detail` is
 * the system's own error domain and code (`kAFAssistantErrorDomain 1101`), shown when the code names no reason.
 */
export type DictationEvent =
  | { readonly session: number; readonly kind: "speechstart" | "speechend" | "end" }
  | { readonly session: number; readonly kind: "result"; readonly text: string; readonly final: boolean }
  | { readonly session: number; readonly kind: "error"; readonly code: string; readonly detail?: string };

/** An error domain and code: letters, digits, dots, dashes and underscores, a space, then a number. */
export const isDictationDetail = (value: unknown): value is string =>
  typeof value === "string" && value.length < 96 && /^[A-Za-z0-9._-]+ -?\d{1,20}$/.test(value);

/** A BCP 47 tag of the shape the recognizer takes (`en-US`, `ko-KR`, `zh-Hant-TW`); nothing else reaches native code. */
export const isDictationLanguage = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(value);

export const isDictationSession = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const MAX_DICTATION_TEXT = 10_000;

export function isDictationEvent(value: unknown): value is DictationEvent {
  if (typeof value !== "object" || value === null) return false;
  const kind: unknown = Reflect.get(value, "kind");
  if (!isDictationSession(Reflect.get(value, "session"))) return false;
  if (kind === "speechstart" || kind === "speechend" || kind === "end") return true;
  if (kind === "result") {
    const text: unknown = Reflect.get(value, "text");
    return (
      typeof text === "string" && text.length <= MAX_DICTATION_TEXT && typeof Reflect.get(value, "final") === "boolean"
    );
  }
  if (kind === "error") {
    const code: unknown = Reflect.get(value, "code");
    const detail: unknown = Reflect.get(value, "detail");
    return (
      typeof code === "string" && /^[a-z-]{1,32}$/.test(code) && (detail === undefined || isDictationDetail(detail))
    );
  }
  return false;
}

export function isDictationStartAnswer(value: unknown): value is DictationStartAnswer {
  if (typeof value !== "object" || value === null) return false;
  if (isDictationSession(Reflect.get(value, "session"))) return true;
  const refused: unknown = Reflect.get(value, "refused");
  const detail: unknown = Reflect.get(value, "detail");
  return (
    DICTATION_REFUSALS.some((known) => known === refused) &&
    (detail === undefined || (typeof detail === "string" && detail.length <= MAX_START_DETAIL))
  );
}

export interface DictationBridge {
  /** Dictation through the system recognizer: present only on a Mac build where it loaded (#726). */
  dictationAvailable?(lang: string): Promise<DictationReach>;
  /** `server`: the person said yes to Apple's servers for this language. */
  dictationStart?(lang: string, server: boolean): Promise<DictationStartAnswer>;
  dictationStop?(session: number): Promise<boolean>;
  dictationAbort?(session: number): Promise<boolean>;
  /** Calls `listener` with every event of the sessions this page started. */
  onDictationEvent?(listener: (event: DictationEvent) => void): void;
}
