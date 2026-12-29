import { type JsonValue, MESH_STATUS_DOC } from "@doriface/protocol";
import { expect, test } from "bun:test";
import type { DocLeases } from "./doc-leases.ts";
import { sharedDocs } from "./doc-parts.ts";
import type { DocStore } from "./status-doc.ts";

const EXPIRES = Date.parse("2026-11-03T12:00:00.000Z");
const join = (nonce: string, expiresAt: number) => ({ nonce, expiresAt: new Date(expiresAt).toISOString() });

test("a paused host's join leaves the list once it expires, in one write (#5583)", async () => {
  // The other host writes the document and is paused: its part and its copy stay as they were.
  const theirs = [join("short", EXPIRES), join("long", EXPIRES + 60_000)];
  const held: DocLeases = {
    claim: () => false,
    holds: (doc) => doc !== MESH_STATUS_DOC,
    release: () => {},
    releaseAll: () => {},
    share: () => false,
    others: (doc) => (doc === MESH_STATUS_DOC ? [{ pending: theirs }] : []),
  };
  let value: JsonValue = { pending: theirs };
  let version = 1;
  const store: DocStore = {
    get: () => Promise.resolve({ value, version }),
    set: (_name, next) => {
      value = next;
      version += 1;
      return Promise.resolve({ version });
    },
  };
  let now = EXPIRES - 1;
  const shared = sharedDocs(
    { status: () => undefined, joins: () => undefined, devices: () => undefined },
    () => held,
    () => now,
  );
  const tick = async (): Promise<void> => {
    shared.share();
    await shared.patch(store);
  };
  await tick();
  expect([version, shared.waitsElsewhere("short")]).toEqual([1, true]);

  now = EXPIRES;
  await tick();
  await tick();
  expect([value, version]).toEqual([{ pending: [join("long", EXPIRES + 60_000)] }, 2]);
  expect(shared.waitsElsewhere("short")).toBe(false);
});
