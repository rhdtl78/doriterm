import { type Frame, FrameDecoder } from "@doriface/protocol";
import type { DataHandler, Link } from "../link.ts";
import { HELLO } from "./hc-session.ts";

/** A core that keeps every byte it is sent, and sends what it is told to. */
export class FakeCore implements Link {
  readonly sent: Uint8Array[] = [];
  #handler: DataHandler | undefined;
  #ended: (() => void) | undefined;
  closed = false;

  send(bytes: Uint8Array): Promise<void> {
    this.sent.push(bytes.slice());
    return Promise.resolve();
  }

  onData(handler: DataHandler): void {
    this.#handler = handler;
  }

  onClose(handler: () => void): void {
    this.#ended = handler;
  }

  close(): void {
    this.closed = true;
  }

  /** The core goes away by itself. */
  end(): void {
    this.#ended?.();
  }

  async reply(bytes: Uint8Array): Promise<void> {
    await this.#handler?.(bytes);
  }

  get sentBytes(): number {
    return this.sent.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  }

  /** The frames sent after the hello line, decoded as hc reads them. */
  frames(): Frame[] {
    const all = new Uint8Array(this.sentBytes);
    let at = 0;
    for (const chunk of this.sent) {
      all.set(chunk, at);
      at += chunk.byteLength;
    }
    return new FrameDecoder().push(all.subarray(HELLO.byteLength));
  }
}
