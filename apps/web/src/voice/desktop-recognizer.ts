import type { DictationEvent, DictationReach, DictationStartAnswer } from "@doriface/protocol/desktop";
import { desktopShell, shellWith } from "../desktop/bridge.ts";
import type { LocalAvailability, Recognizer, RecognizerClass, RecognizerOptions } from "./recognizer.ts";

/**
 * The desktop app's recognizer: the system's own (macOS Speech, #726; Windows SAPI, #749), run by the app's main
 * process, on this computer unless the person allowed Apple's servers for a language macOS has no on-device recognizer
 * for. The page never captures audio; it starts and stops a session and hears its events.
 */
export interface DesktopDictation {
  /** What a language the system cannot recognize at all is told, by the system this shell runs on. */
  readonly unavailableReason: "device-mac" | "device-windows";
  reach(lang: string): Promise<DictationReach>;
  /** `server`: the person's yes to Apple's servers for `lang`. */
  start(lang: string, server: boolean): Promise<DictationStartAnswer>;
  stop(session: number): void;
  abort(session: number): void;
  /** Calls `listener` with every session event the shell sends this page. */
  onEvent(listener: (event: DictationEvent) => void): void;
}

const report = (what: string) => (error: unknown) => console.error(`dictation ${what}: ${String(error)}`);

/** The shell's dictation, or null outside the desktop app or in a build without it (Linux, no addon). */
export function desktopDictation(scope: object = globalThis): DesktopDictation | null {
  const shell = shellWith(
    ["dictationAvailable", "dictationStart", "dictationStop", "dictationAbort", "onDictationEvent"],
    scope,
  );
  if (shell === null) return null;
  return {
    unavailableReason: desktopShell(scope)?.platform === "win32" ? "device-windows" : "device-mac",
    reach: shell.dictationAvailable,
    start: shell.dictationStart,
    stop: (session) => void shell.dictationStop(session).catch(report("stop")),
    abort: (session) => void shell.dictationAbort(session).catch(report("abort")),
    onEvent: shell.onDictationEvent,
  };
}

const emit = (target: EventTarget, type: string, fields: Record<string, unknown> = {}): void => {
  target.dispatchEvent(Object.assign(new Event(type), fields));
};

/**
 * The shell's sessions as the page's `Recognizer`: the same events a browser recognizer fires, so `Dictation` drives it
 * unchanged. On the device unless `processLocally` is turned off for a language with the person's yes to Apple's
 * servers; there is nothing to install.
 */
export function desktopRecognizer(shell: DesktopDictation): RecognizerClass {
  const live = new Map<number, DesktopRecognizer>();
  shell.onEvent((event) => live.get(event.session)?.hear(event));

  class DesktopRecognizer extends EventTarget implements Recognizer {
    lang = "";
    continuous = false;
    interimResults = true;
    processLocally = true;
    #session: number | null = null;
    #stopping = false;
    #done = false;

    start(): void {
      void this.#open();
    }

    stop(): void {
      if (this.#session === null) this.#stopping = true;
      else shell.stop(this.#session);
    }

    /** Ends the session now; like a browser recognizer, it reports `aborted` and then ends. */
    abort(): void {
      if (this.#done) return;
      if (this.#session !== null) shell.abort(this.#session);
      this.#finish("aborted");
    }

    hear(event: DictationEvent): void {
      if (this.#done) return;
      if (event.kind === "result") {
        const result = Object.assign([{ transcript: event.text, confidence: 1 }], { isFinal: event.final });
        emit(this, "result", { resultIndex: 0, results: [result] });
      } else if (event.kind === "error") emit(this, "error", { error: event.code, detail: event.detail });
      else if (event.kind === "end") this.#finish(null);
      else emit(this, event.kind);
    }

    async #open(): Promise<void> {
      const answer = await shell
        .start(this.lang, !this.processLocally)
        .catch((): DictationStartAnswer => ({ refused: "service" }));
      if (this.#done) {
        if ("session" in answer) shell.abort(answer.session);
        return;
      }
      if ("refused" in answer) return this.#finish(answer.refused, answer.detail);
      this.#session = answer.session;
      live.set(answer.session, this);
      emit(this, "start");
      if (this.#stopping) shell.stop(answer.session);
    }

    #finish(error: string | null, detail?: string): void {
      this.#done = true;
      if (this.#session !== null) live.delete(this.#session);
      if (error !== null) emit(this, "error", { error, detail });
      emit(this, "end");
    }
  }

  const reach = async (options: RecognizerOptions): Promise<DictationReach> => {
    const lang = options.langs[0];
    if (lang === undefined) return "none";
    return shell.reach(lang).catch((): DictationReach => "none");
  };
  const available = async (options: RecognizerOptions): Promise<LocalAvailability> =>
    (await reach(options)) === "device" ? "available" : "unavailable";
  const server = async (options: RecognizerOptions): Promise<boolean> => (await reach(options)) === "server";
  return Object.assign(DesktopRecognizer, { available, server });
}
