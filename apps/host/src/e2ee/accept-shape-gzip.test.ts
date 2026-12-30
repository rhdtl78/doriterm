import { generateX25519, rawStaticKey, secureLink, type SecureLink } from "@doriface/crypto";
import { memoryLinkPair, type MemoryEnd } from "@doriface/crypto/testing";
import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { acceptE2ee } from "./accept.ts";
import { pairingHost, type PairingHost } from "../testing/pairing-harness.ts";

const hosts: PairingHost[] = [];
afterEach(() => {
  for (const host of hosts.splice(0)) rmSync(host.dir, { recursive: true, force: true });
});

function frame(value: unknown): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: 7, result: value }));
  const bytes = new Uint8Array(json.length + 9);
  new DataView(bytes.buffer).setUint32(5, json.length, true);
  bytes.set(json, 9);
  return bytes;
}

const reply = frame({
  terminals: Array.from({ length: 60 }, (_, id) => ({
    id,
    title: "build",
    address: `t${id}`,
    rows: 24,
    cols: 80,
    state: "connected",
  })),
});

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function session(shapeGzip?: boolean): Promise<{
  readonly hostEnd: MemoryEnd;
  readonly served: SecureLink;
  readonly client: SecureLink;
  readonly received: Uint8Array[];
}> {
  const host = pairingHost();
  hosts.push(host);
  const device = generateX25519();
  host.deps.devices.add(device.publicKey, "laptop");
  const deps = shapeGzip === undefined ? host.deps : { ...host.deps, shapeGzip };
  const [clientEnd, hostEnd] = memoryLinkPair();
  const [served, client] = await Promise.all([
    acceptE2ee(hostEnd, deps, { kind: "lan" }),
    secureLink(clientEnd, {
      role: "initiator",
      hostId: host.deps.identity.hostId,
      staticKey: rawStaticKey(device),
      remoteStatic: host.deps.identity.noise.publicKey,
      shapeGzip: true,
    }),
  ]);
  if (served === undefined) throw new Error("the host refused the session");
  const received: Uint8Array[] = [];
  client.onData((bytes) => received.push(bytes));
  return { hostEnd, served, client, received };
}

describe("a host's shape-gzip setting on an hc session (contract v1.17)", () => {
  test("off: a client that offers gzShape:1 gets no echo and a large eligible reply in the original format", async () => {
    const { hostEnd, served, client, received } = await session(false);
    try {
      expect(client.shapeGzip).toBeUndefined();
      expect(served.shapeGzip).toBeUndefined();
      served.send(reply);
      expect(hostEnd.sent.at(-1)?.byteLength).toBe(reply.length + 16);
      await flush();
      expect(received).toEqual([reply]);
    } finally {
      client.close();
    }
  });

  test("on by default: the same offer is echoed and the same reply is compressed", async () => {
    const { hostEnd, served, client, received } = await session();
    try {
      expect(client.shapeGzip).toBe(true);
      expect(served.shapeGzip).toBe(true);
      served.send(reply);
      expect(hostEnd.sent.at(-1)?.byteLength ?? reply.length).toBeLessThan(reply.length + 16);
      await flush();
      expect(received).toEqual([reply]);
    } finally {
      client.close();
    }
  });
});
