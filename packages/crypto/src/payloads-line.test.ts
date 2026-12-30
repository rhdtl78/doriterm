import { describe, expect, test } from "bun:test";
import {
  decodeHello,
  decodeReplyPayload,
  encodePairingHello,
  encodeReply,
  encodeSessionHello,
  fitLanUrls,
  MAX_EARLY_BYTES,
  PayloadError,
} from "./payloads.ts";
import { SUITE_RECORD_LENGTH } from "./suite-record.ts";

const MAX_LINE = 256;
const lineLength = (encoded: Uint8Array): number => encoded.indexOf(0x0a) + 1;
const LONGEST_URL = "ws://[ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255]:65535/v1/e2ee";
const ALL_FIELDS = { recordBatching: true, pq: true, shapeGzip: true };
const record = new Uint8Array(SUITE_RECORD_LENGTH).fill(7);

describe("the longest possible handshake line stays within 256 bytes including the LF", () => {
  test("message 1: the longest session stream with every optional field, gzShape included", () => {
    const hello = encodeSessionHello(undefined, "restore-owner", ALL_FIELDS);
    expect(lineLength(hello)).toBeLessThanOrEqual(MAX_LINE);
    expect(decodeHello("IK", hello)).toEqual({
      kind: "session",
      early: new Uint8Array(0),
      stream: "restore-owner",
      recordBatching: true,
      pq: true,
      shapeGzip: true,
    });
  });

  test("message 1: a pairing hello with a 64-code-unit name of 3-byte characters and every optional field", () => {
    const name = "\uac00".repeat(64);
    const hello = encodePairingHello(name, undefined, { ...ALL_FIELDS, wait: true });
    expect(lineLength(hello)).toBeLessThanOrEqual(MAX_LINE);
    expect(decodeHello("IKpsk2", hello)).toMatchObject({
      kind: "pairing",
      name,
      recordBatching: true,
      pq: true,
      wait: true,
    });
  });

  test("message 2: every optional field with the LAN URLs fitLanUrls fits at the longest URL length", () => {
    const fitted = fitLanUrls(Array(8).fill(LONGEST_URL), ALL_FIELDS);
    expect(fitted.length).toBeGreaterThan(0);
    const reply = encodeReply(fitted, ALL_FIELDS, record);
    expect(lineLength(reply)).toBeLessThanOrEqual(MAX_LINE);
    expect(decodeReplyPayload(reply, { record: true })).toMatchObject({
      lanUrls: fitted,
      recordBatching: true,
      shapeGzip: true,
      record,
    });
  });

  test("message 2: the longest reply with every field reaches exactly 256 bytes", () => {
    const longest = [
      LONGEST_URL,
      LONGEST_URL,
      "ws://[2001:db8::123:4567:89ab]:65535/v1/e2ee",
      "ws://[::]:65535/v1/e2ee",
    ];
    const fitted = fitLanUrls(longest, ALL_FIELDS);
    expect(fitted).toEqual(longest);
    expect(lineLength(encodeReply(fitted, ALL_FIELDS, record))).toBe(MAX_LINE);
  });

  test("message 2: fitLanUrls reserves room for gzShape so the next URL cannot overflow", () => {
    const urls = [LONGEST_URL, LONGEST_URL, "ws://[2001:db8::1234:5678:9abc]:65535/v1/e2ee", "ws://[::]:65535/v1/e2ee"];
    const fitted = fitLanUrls(urls, ALL_FIELDS);
    expect(fitted).toEqual(urls.slice(0, 3));
    expect(lineLength(encodeReply(fitted, ALL_FIELDS, record))).toBeLessThanOrEqual(MAX_LINE);
  });

  test("message 2: no combination of optional fields and MAX_LAN_URLS long URLs overflows once fitted", () => {
    for (const recordBatching of [false, true]) {
      for (const pq of [false, true]) {
        for (const shapeGzip of [false, true]) {
          const options = { recordBatching, pq, shapeGzip };
          const fitted = fitLanUrls(Array(8).fill(LONGEST_URL), options);
          const encoded = encodeReply(fitted, options, pq ? record : undefined);
          expect(lineLength(encoded)).toBeLessThanOrEqual(MAX_LINE);
        }
      }
    }
  });

  test("message 2: unfitted MAX_LAN_URLS long URLs are refused instead of overflowing the line", () => {
    expect(() => encodeReply(Array(8).fill(LONGEST_URL), ALL_FIELDS, record)).toThrow(PayloadError);
  });

  test("early bytes are capped at MAX_EARLY_BYTES and are not part of the 256-byte line", () => {
    const hello = encodeSessionHello(new Uint8Array(MAX_EARLY_BYTES), "hc", ALL_FIELDS);
    expect(lineLength(hello)).toBeLessThanOrEqual(MAX_LINE);
    expect(hello.byteLength).toBe(lineLength(hello) + MAX_EARLY_BYTES);
  });
});
