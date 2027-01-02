import { encodeFrame, FrameKind, HEADER_BYTES } from "@doriface/protocol";

/**
 * How long a signal key stays behind the input in front of it. The kernel empties the terminal's input as it comes: a
 * shell that has seen the input but not read it yet then waits for a byte, and fish takes no other signal until one comes
 * (#5328).
 */
const BEFORE_MS = 50;
/** How long what follows a signal stays behind it: before that bash can still have the old line. */
const BEHIND_MS = 100;
/** Input as long as this is no key: a paste, or a file sent through the terminal. */
const TYPED_BYTES = 256;
const PASTE_START = "\u001b[200~";

/** Ctrl+C, Ctrl+Z and Ctrl+\\, as a terminal sends them. */
const isSignal = (byte: number | undefined): boolean => byte === 0x03 || byte === 0x1a || byte === 0x1c;

interface Waiting {
  readonly bytes: Uint8Array;
  /** The terminal this is input for; undefined for anything else, which only keeps its place. */
  readonly channel: number | undefined;
  readonly signal: boolean;
  readonly sent: (taken: Promise<void>) => void;
}

/** Where the input of one terminal stands. */
interface Last {
  input: number;
  signal: number;
}

/**
 * Sends to the core, in order, with a signal key kept apart from the input around it: a line that delivers all at once
 * what was typed one after the other takes away the time a shell needs. While one waits, everything behind it on the
 * connection waits as well, so that no answer of the core says that a key is there which is not.
 */
export class SignalSpace {
  readonly #send: (bytes: Uint8Array) => Promise<void>;
  readonly #terminals = new Map<number, Last>();
  readonly #typed = new WeakMap<Uint8Array, { readonly channel: number; readonly cut: boolean }>();
  readonly #waiting: Waiting[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #whenSent: (() => void) | undefined;

  constructor(send: (bytes: Uint8Array) => Promise<void>) {
    this.#send = send;
  }

  /** Whether an input frame of this length is looked into: it has to be read whole. */
  static takes(length: number): boolean {
    return length <= TYPED_BYTES;
  }

  /** The frame is input for that terminal. `cut`: it was typed, so a signal in it is one. In a paste it is text. */
  input(channel: number, frame: Uint8Array, cut: boolean): Uint8Array {
    this.#typed.set(frame, { channel, cut });
    return frame;
  }

  /** Input for that terminal that is not looked into goes by. */
  passed(channel: number): void {
    this.#of(channel).input = performance.now();
  }

  closed(channel: number): void {
    this.#terminals.delete(channel);
  }

  async send(parts: readonly Uint8Array[]): Promise<void> {
    await Promise.all(
      parts.flatMap((part) =>
        this.#pieces(part).map(({ bytes, channel, signal }) => {
          const { promise, resolve } = Promise.withResolvers<void>();
          this.#waiting.push({ bytes, channel, signal, sent: resolve });
          this.#go();
          return promise;
        }),
      ),
    );
  }

  /** Runs once nothing waits any more: at once, but behind a signal that is still on its way. */
  whenSent(run: () => void): void {
    this.#whenSent = run;
    this.#go();
  }

  /** The core is gone: nothing more is sent. */
  end(): void {
    this.#whenSent = undefined;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    for (const { sent } of this.#waiting.splice(0)) sent(Promise.resolve());
  }

  #of(channel: number): Last {
    const last = this.#terminals.get(channel) ?? { input: Number.NEGATIVE_INFINITY, signal: Number.NEGATIVE_INFINITY };
    this.#terminals.set(channel, last);
    return last;
  }

  #go(): void {
    if (this.#timer !== undefined) return;
    for (let next = this.#waiting[0]; next !== undefined; next = this.#waiting[0]) {
      const { bytes, channel, signal, sent } = next;
      const now = performance.now();
      if (channel !== undefined) {
        const last = this.#of(channel);
        const wait = (signal ? last.input + BEFORE_MS : last.signal + BEHIND_MS) - now;
        if (wait > 0) {
          this.#timer = setTimeout(() => {
            this.#timer = undefined;
            this.#go();
          }, Math.ceil(wait));
          return;
        }
        if (signal) last.signal = now;
        else last.input = now;
      }
      this.#waiting.shift();
      sent(this.#send(bytes));
    }
    const run = this.#whenSent;
    this.#whenSent = undefined;
    run?.();
  }

  /** A typed frame cut at its signals; every other part as it is. */
  #pieces(part: Uint8Array): readonly Pick<Waiting, "bytes" | "channel" | "signal">[] {
    const typed = this.#typed.get(part);
    const channel = typed?.channel;
    if (channel === undefined || typed?.cut !== true) return [{ bytes: part, channel, signal: false }];
    const payload = part.subarray(HEADER_BYTES);
    const first = payload.findIndex(isSignal);
    if (first === -1 || Buffer.from(payload).includes(PASTE_START)) return [{ bytes: part, channel, signal: false }];
    const kind = part[4] ?? FrameKind.Data;
    const pieces: Pick<Waiting, "bytes" | "channel" | "signal">[] = [];
    for (let from = 0; from < payload.length;) {
      const signal = isSignal(payload[from]);
      const rest = payload.subarray(from);
      const length = rest.findIndex((byte) => isSignal(byte) !== signal);
      const piece = length === -1 ? rest : rest.subarray(0, length);
      pieces.push({ bytes: encodeFrame(channel, kind, piece), channel, signal });
      from += piece.length;
    }
    return pieces;
  }
}
