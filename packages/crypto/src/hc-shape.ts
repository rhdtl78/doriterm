// Only public protocol vocabulary can enter a dictionary. In particular neither a
// terminal's text nor a document's arbitrary property names are public vocabulary.
const fields = new Set(
  [
    "jsonrpc",
    "id",
    "result",
    "value",
    "version",
    "name",
    "address",
    "terminal",
    "terminals",
    "machines",
    "machine",
    "host",
    "state",
    "session",
    "target",
    "temporary",
    "via",
    "created_ms",
    "finished_ms",
    "status",
    "labels",
    "title",
    "command",
    "cwd",
    "pid",
    "foreground",
    "rows",
    "cols",
    "exit_code",
    "signal",
    "keep",
    "hostId",
    "meshId",
    "members",
    "devices",
    "pending",
    "fingerprint",
    "kind",
    "self",
    "line",
    "recent",
    "connected",
    "lastSync",
    "localName",
    "revoked",
    "removed",
    "generation",
    "sync",
    "relay",
    "sent",
    "received",
    "at",
    "days",
    "quarters",
    "peer",
    "since",
    "day",
    "usage",
    "uplink",
    "budget",
    "notices",
    "admittedBy",
  ].map((field) => `"${field}"`),
);

// HC: channel (u32), kind (u8), payload length (u32). Never buffer a partial
// frame or compress across two frames that happened to arrive in one write.
const HEADER = 9;
const decoder = new TextDecoder();
const quote = 34;
const escape = 92;
const colon = 58;

export interface Shape {
  readonly syntax: Uint8Array;
  readonly literals: Uint8Array;
}

function stringEnd(bytes: Uint8Array, start: number): number {
  for (let i = start + 1; i < bytes.length; i++) {
    if (bytes[i] === escape) i++;
    else if (bytes[i] === quote) return i + 1;
  }
  return -1;
}

const punctuation = (c: number): boolean => c === 123 || c === 125 || c === 91 || c === 93 || c === colon || c === 44;

/** A zero in the syntax denotes a length-prefixed literal in the separate, uncompressed column. */
export function publicShape(frame: Uint8Array): Shape | undefined {
  if (frame.length <= HEADER || frame[HEADER] !== 123) return;
  const header = new DataView(frame.buffer, frame.byteOffset, HEADER);
  if (
    header.getUint32(0, true) !== 0 ||
    header.getUint8(4) !== 0 ||
    header.getUint32(5, true) !== frame.length - HEADER
  )
    return;
  const syntax = new Uint8Array(frame.length);
  const literals = new Uint8Array(frame.length);
  let n = 0;
  let k = 0;
  let start = 0;
  let result = false;
  const save = (end: number): boolean => {
    if (start === end) return true;
    const length = end - start;
    if (k + 2 + length > literals.length) return false;
    syntax[n++] = 0;
    literals[k++] = length & 255;
    literals[k++] = length >>> 8;
    literals.set(frame.subarray(start, end), k);
    k += length;
    return true;
  };
  for (let i = HEADER; i < frame.length;) {
    const c = frame[i];
    if (c === undefined) return;
    if (c === quote) {
      const end = stringEnd(frame, i);
      if (end < 0) return;
      if (frame[end] === colon && end - i <= 20) {
        const key = decoder.decode(frame.subarray(i, end));
        if (fields.has(key)) {
          if (!save(i)) return;
          if (key === '"result"') result = true;
          syntax.set(frame.subarray(i, end), n);
          n += end - i;
          start = end;
        }
      }
      i = end;
    } else {
      if (punctuation(c)) {
        if (!save(i)) return;
        syntax[n++] = c;
        start = i + 1;
      }
      i++;
    }
  }
  if (!result || !save(frame.length)) return;
  return { syntax: syntax.subarray(0, n), literals: literals.subarray(0, k) };
}

export function restoreShape({ syntax, literals }: Shape, length: number): Uint8Array {
  const restored = new Uint8Array(length);
  const lengths = new DataView(literals.buffer, literals.byteOffset, literals.byteLength);
  let offset = 0;
  let cursor = 0;
  for (const byte of syntax) {
    if (offset >= length) throw new RangeError("too much HC data");
    if (byte !== 0) {
      restored[offset++] = byte;
      continue;
    }
    const size = lengths.getUint16(cursor, true);
    cursor += 2;
    if (size === 0 || cursor + size > literals.length) throw new RangeError("bad HC literal length");
    restored.set(literals.subarray(cursor, cursor + size), offset);
    offset += size;
    cursor += size;
  }
  if (cursor !== literals.length || offset !== length) throw new RangeError("incomplete HC shape");
  return restored;
}
