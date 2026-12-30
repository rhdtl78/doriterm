import { expect, test } from "bun:test";
import { publicShape } from "./hc-shape.ts";
import { decodeRecord, encodeRecord, GZIP_FLOOR } from "./shape-gzip.ts";
import { CodedCloseError, memoryLinkPair } from "./testing/memory-link.ts";
import { collect, established, flush, linkPairing } from "./testing/secure-link-fixture.ts";
import { MAX_PLAINTEXT } from "./transport.ts";

function frame(value: unknown, channel = 0) {
  const json = new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: 7, result: value }));
  const bytes = new Uint8Array(json.length + 9);
  const fields = new DataView(bytes.buffer);
  fields.setUint32(0, channel, true);
  fields.setUint32(5, json.length, true);
  bytes.set(json, 9);
  return bytes;
}

const list = (value: string) => ({
  terminals: Array.from({ length: 90 }, (_, id) => ({
    id,
    title: value,
    address: `t${id}`,
    rows: 24,
    cols: 80,
    state: "connected",
  })),
});
const reply = frame(list("demo"));
const both = { client: true, host: true };

test.each([{ client: false, host: false }, { client: false, host: true }, { client: true, host: false }, both])(
  "only mutual agreement shrinks a reply, never client traffic: %j",
  async (shapeGzip) => {
    const { client, server, clientEnd, hostEnd } = await established({ shapeGzip });
    const enabled = shapeGzip.client && shapeGzip.host;
    try {
      expect(client.shapeGzip === true).toBe(enabled);
      expect(server.shapeGzip === true).toBe(enabled);
      const seen = collect(client);
      const upstream = collect(server);
      server.send(reply);
      const encrypted = hostEnd.sent.at(-1);
      if (enabled) expect(encrypted?.length).toBeLessThan(reply.length);
      else expect(encrypted?.length).toBe(reply.length + 16);
      const sent = clientEnd.sent.length;
      client.sendImmediate(reply);
      expect(clientEnd.sent).toHaveLength(sent + 1);
      expect(clientEnd.sent.at(-1)?.length).toBe(reply.length + 16);
      await flush();
      expect(seen).toEqual([reply]);
      expect(upstream).toEqual([reply]);
    } finally {
      client.close();
    }
  },
);

test("pairing never negotiates the HC extension", async () => {
  const { client, server } = await established({ pairing: linkPairing("test"), shapeGzip: both });
  expect(client.shapeGzip).toBeUndefined();
  expect(server.shapeGzip).toBeUndefined();
  client.close();
});

test("the dictionary excludes arbitrary fields, credentials, values, escapes and user text", () => {
  const first = frame({ ...list('x"},"title":"private'), privateKey: "sensitive", code: "123456", rows: 912345 });
  const second = frame({ ...list("다른 내용"), otherKey: "unused", code: "999999", rows: 8 });
  const shape = publicShape(first);
  const other = publicShape(second);
  if (!shape || !other) throw Error("expected two public shapes");
  expect(shape.syntax).toEqual(other.syntax);
  expect(new TextDecoder().decode(shape.syntax)).not.toMatch(/private|sensitive|123456|912345/);
  for (const plain of [first, second]) {
    const packed = encodeRecord(plain, true);
    expect(packed.length).toBeLessThan(plain.length);
    expect(decodeRecord(packed, MAX_PLAINTEXT)).toEqual(plain);
    expect(encodeRecord(plain, true)).toEqual(packed);
  }
});

test("input, small, partial, joined and non-RPC frames bypass compression", () => {
  for (const bytes of [
    frame("ok"),
    frame(list("demo"), 1),
    reply.subarray(0, -1),
    new Uint8Array([...reply, ...reply]),
  ]) {
    expect(encodeRecord(bytes, true)).toBe(bytes);
  }
  expect(encodeRecord(reply, false)).toBe(reply);
  expect(encodeRecord(new Uint8Array(GZIP_FLOOR - 1), true)).toHaveLength(GZIP_FLOOR - 1);
});

test("reject oversized, truncated, unknown and dishonest length records", () => {
  const packed = encodeRecord(reply, true);
  const memberSize = new DataView(packed.buffer).getUint16(4, true);
  expect(() => decodeRecord(packed, reply.length - 1)).toThrow();
  expect(() => decodeRecord(packed.subarray(0, -1), MAX_PLAINTEXT)).toThrow();
  expect(() => decodeRecord(Uint8Array.of(255, 2), MAX_PLAINTEXT)).toThrow();
  for (const size of [0, 1, 0xffffffff]) {
    const wrong = packed.slice();
    new DataView(wrong.buffer).setUint32(6 + memberSize - 4, size, true);
    expect(() => decodeRecord(wrong, MAX_PLAINTEXT)).toThrow();
  }
});

test("the host receives even marker-like client input unmodified in the same turn", async () => {
  const { client, server } = await established({ shapeGzip: both, synchronous: true, recordBatching: true });
  const input = collect(server);
  const bytes = Uint8Array.of(255, 1, 2, 3);
  client.sendImmediate(bytes);
  expect(input).toEqual([bytes]);
  client.close();
});

test("reserved leading byte round-trips across a maximum record boundary", async () => {
  const { server, client } = await established({ shapeGzip: both });
  const received = collect(client);
  const raw = new Uint8Array(MAX_PLAINTEXT + 1).fill(255);
  server.send(raw);
  await flush();
  expect(Buffer.concat(received).equals(raw)).toBe(true);
  client.close();
});

test("a resumed batched session replays one outstanding compressed reply exactly once", async () => {
  const { clientEnd, hostEnd, client, server } = await established({ shapeGzip: both, recordBatching: true });
  client.allowResume();
  server.allowResume();
  const seen = collect(client);
  clientEnd.end(new CodedCloseError(1006, "offline"));
  hostEnd.end(new CodedCloseError(1006, "offline"));
  await flush();
  server.send(reply);
  const [nextClient, nextHost] = memoryLinkPair();
  const accepted = Promise.withResolvers<boolean>();
  const off = nextHost.onData((first) => {
    off();
    accepted.resolve(server.accept(nextHost, first));
  });
  await client.resume(nextClient);
  expect(await accepted.promise).toBe(true);
  await flush();
  expect(seen).toEqual([reply]);
  client.close();
});
