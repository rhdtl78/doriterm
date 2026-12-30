import { gunzipSync, gzipSync } from "fflate";
import { publicShape, restoreShape } from "./hc-shape.ts";

export const GZIP_FLOOR = 1024;
const MAX_MEMBER = 4096;
const HEADER = 6;
const MARK = 255;
const SHAPE = 1;
const ESCAPE = 0;
const MAX_RATIO = 64;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export interface ShapeCodec {
  readonly send?: { readonly escapeLength: typeof escapeLength; readonly encode: typeof encodeRecord };
  readonly receive?: (plain: Uint8Array, limit: number) => Uint8Array;
}

export function shapeCodec(role: "initiator" | "responder"): ShapeCodec {
  return role === "responder" ? { send: { escapeLength, encode: encodeRecord } } : { receive: decodeRecord };
}

// The attachment is inside the authenticated record. 0xff 0 escapes a literal
// leading 0xff. Every other uncompressed record is unchanged, including input.
export function escapeLength(first: number | undefined): number {
  return first === MARK ? 1 : 0;
}

export function encodeRecord(raw: Uint8Array, mayCompress: boolean): Uint8Array {
  if (raw[0] === MARK) {
    const escaped = new Uint8Array(raw.length + 1);
    escaped[0] = MARK;
    escaped[1] = ESCAPE;
    escaped.set(raw.subarray(1), 2);
    return escaped;
  }
  if (!mayCompress || raw.length < GZIP_FLOOR) return raw;
  const parts = publicShape(raw);
  if (!parts || parts.syntax.length < 128 || parts.literals.length + HEADER >= raw.length) return raw;
  const member = gzipSync(parts.syntax, { level: 1, mem: 4, mtime: 0 });
  const size = HEADER + member.length + parts.literals.length;
  if (size >= raw.length || member.length > MAX_MEMBER || parts.syntax.length > member.length * MAX_RATIO) return raw;
  const packed = new Uint8Array(size);
  packed[0] = MARK;
  packed[1] = SHAPE;
  const fields = view(packed);
  fields.setUint16(2, raw.length, true);
  fields.setUint16(4, member.length, true);
  packed.set(member, HEADER);
  packed.set(parts.literals, HEADER + member.length);
  return packed;
}

export function decodeRecord(record: Uint8Array, limit: number): Uint8Array {
  if (record[0] !== MARK) return record;
  if (record[1] === ESCAPE) {
    const raw = record.slice(1);
    raw[0] = MARK;
    return raw;
  }
  if (record[1] !== SHAPE || record.length < HEADER) throw new RangeError("invalid HC record kind");
  const fields = view(record);
  const length = fields.getUint16(2, true);
  const size = fields.getUint16(4, true);
  if (
    length < GZIP_FLOOR ||
    length > limit ||
    length <= record.length ||
    size < 20 ||
    size > MAX_MEMBER ||
    HEADER + size >= record.length
  )
    throw new RangeError("invalid HC record size");
  const member = record.subarray(HEADER, HEADER + size);
  const expanded = view(member).getUint32(size - 4, true);
  if (member[3] !== 0 || expanded === 0 || expanded > length || expanded > size * MAX_RATIO)
    throw new RangeError("invalid HC gzip member");
  // fflate truncates to the supplied buffer. The extra byte detects a dishonest
  // trailer without using an untrusted ISIZE as an unbounded allocation.
  const syntax = gunzipSync(member, { out: new Uint8Array(expanded + 1) });
  if (syntax.length !== expanded) throw new RangeError("invalid HC gzip length");
  return restoreShape({ syntax, literals: record.subarray(HEADER + size) }, length);
}
