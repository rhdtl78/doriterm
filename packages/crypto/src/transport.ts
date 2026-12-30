import { type CipherState, MAX_MESSAGE, TAG_LENGTH } from "./noise/cipher-state.ts";
import type { ShapeCodec } from "./shape-gzip.ts";

/** The largest plaintext one Noise transport message carries: 65535 minus the 16-byte tag. */
export const MAX_PLAINTEXT = MAX_MESSAGE - TAG_LENGTH;
/**
 * What the dialing side puts in a record: one byte less, so four records with their batch lengths are exactly 256 KiB and
 * two such messages fill the relay's 512 KiB session window. At the maximum, only three would fit.
 */
export const DIALER_PLAINTEXT = MAX_PLAINTEXT - 1;
/** Messages per direction between two `REKEY()`s. */
export const REKEY_INTERVAL = 2 ** 20;

const EMPTY = new Uint8Array(0);

/** The record layer: one Noise transport message per record, plaintext chunked to at most {@link MAX_PLAINTEXT}. */
export class Transport {
  readonly #send: CipherState;
  readonly #receive: CipherState;
  readonly #chunk: number;
  readonly #gzip: ShapeCodec | undefined;

  constructor(send: CipherState, receive: CipherState, chunk = MAX_PLAINTEXT, gzip?: ShapeCodec) {
    if (chunk < 1 || (gzip?.send && chunk < 2)) throw new RangeError("record chunk is too small");
    this.#send = send;
    this.#receive = receive;
    this.#chunk = chunk;
    this.#gzip = gzip;
  }

  /** Encrypts a stream write as one record per chunk; an empty write is one empty record. */
  seal(plaintext: Uint8Array): Uint8Array[] {
    const records: Uint8Array[] = [];
    let offset = 0;
    do {
      const reserve = this.#gzip?.send?.escapeLength(plaintext[offset]) ?? 0;
      const chunk = plaintext.subarray(offset, offset + this.#chunk - reserve);
      const plain = this.#gzip?.send?.encode(chunk, chunk.length === plaintext.length) ?? chunk;
      records.push(this.#send.encryptWithAd(EMPTY, plain));
      offset += chunk.length;
    } while (offset < plaintext.byteLength);
    return records;
  }

  /** Decrypts the next record: RangeError when oversized, DecryptError when tampered, replayed or reordered. */
  open(record: Uint8Array): Uint8Array {
    if (record.byteLength > MAX_MESSAGE) throw new RangeError("record exceeds 65535 bytes");
    const plain = this.#receive.decryptWithAd(EMPTY, record);
    return this.#gzip?.receive?.(plain, MAX_PLAINTEXT) ?? plain;
  }
}
