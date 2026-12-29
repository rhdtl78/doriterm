import { HcConnection } from "@doriface/client";
import { type JsonValue, MESH_STATUS_DOC, type MeshStatus } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { createHcSession } from "../testing/hc-session.ts";
import { meshFixture } from "../testing/mesh-fixture.ts";
import { spawnHcLink } from "./hc-machines.ts";
import { publishMeshStatusOnCore } from "./status-publisher.ts";
import { meshStatus } from "./status.ts";

const NOW = new Date("2026-11-03T12:00:00.000Z");
const status = meshStatus(meshFixture(NOW).sources, NOW);
const other: MeshStatus = { ...status, self: "the-other-host" };

/** Long enough that only the ticks the test asks for run, besides those a doc event asks for. */
const NEVER = 3_600_000;

async function read(
  session: ReturnType<typeof createHcSession>,
  name: string = MESH_STATUS_DOC,
): Promise<{ value: JsonValue; version: number }> {
  const link = spawnHcLink({ hc: session.hc, session: session.name, env: session.env });
  const core = await HcConnection.open(link);
  try {
    return await core.call("doc.get", { name });
  } finally {
    core.close();
    link.close();
  }
}

test("two hosts ticking on one core write the status once, and the second takes over once the first stops (#5583)", async () => {
  const session = createHcSession("dh-two-hosts");
  const target = { hc: session.hc, session: session.name, env: session.env };
  const start = (own: MeshStatus) =>
    publishMeshStatusOnCore(
      target,
      () => own,
      own.self,
      () => {},
      undefined,
      NEVER,
    );
  const first = start(status);
  await first.settled();
  const second = start(other);
  try {
    await second.settled();
    await first.tick();
    await second.tick();
    await first.tick();
    await second.tick();
    const settled = await read(session);
    expect(settled.value).toMatchObject({ self: status.self });
    expect(settled.version).toBe(1);

    await first.stop();
    await second.tick();
    expect((await read(session)).value).toMatchObject({ self: other.self });
  } finally {
    await first.stop();
    await second.stop();
    await session.dispose();
  }
});

const join = (nonce: string): MeshStatus["pending"][number] => ({
  nonce,
  name: nonce,
  hostId: `host-${nonce}`,
  fingerprint: "aaaa-bbbb",
  expiresAt: "2099-01-01T00:00:00.000Z",
  kind: "client",
});

const nonces = (value: JsonValue): unknown =>
  (value as { pending: { nonce: string }[] }).pending.map((pending) => pending.nonce);

test("a join waiting on either host is listed, written once, and left for its own host to answer (#5583)", async () => {
  const session = createHcSession("dh-two-hosts-joins");
  const target = { hc: session.hc, session: session.name, env: session.env };
  let asked: MeshStatus["pending"] = [join("first")];
  let waiting: MeshStatus["pending"] = [join("second")];
  const start = (own: () => MeshStatus) => publishMeshStatusOnCore(target, own, own().self, () => {}, undefined, NEVER);
  const first = start(() => ({ ...status, pending: asked }));
  await first.settled();
  const second = start(() => ({ ...other, pending: waiting }));
  try {
    await second.settled();
    const both = await read(session);
    expect(both.value).toMatchObject({ self: status.self });
    expect(nonces(both.value)).toEqual(["first", "second"]);
    await first.tick();
    await second.tick();
    await first.tick();
    await second.tick();
    expect((await read(session)).version).toBe(both.version);
    expect([first.waitsElsewhere("second"), second.waitsElsewhere("second")]).toEqual([true, false]);
    expect(first.waitsElsewhere("nobody")).toBe(false);

    waiting = [];
    await second.tick();
    expect(nonces((await read(session)).value)).toEqual(["first"]);
    asked = [];
    await first.tick();
    expect(nonces((await read(session)).value)).toEqual([]);
  } finally {
    await first.stop();
    await second.stop();
    await session.dispose();
  }
});

test("a join waiting on a host in no mesh is listed in the other host's status (#5583)", async () => {
  const session = createHcSession("dh-two-hosts-solo");
  const target = { hc: session.hc, session: session.name, env: session.env };
  const here = { ...status, pending: [join("here")] };
  const first = publishMeshStatusOnCore(
    target,
    () => here,
    here.self,
    () => {},
    undefined,
    NEVER,
  );
  await first.settled();
  const solo = publishMeshStatusOnCore(
    target,
    () => undefined,
    "solo-host",
    () => {},
    undefined,
    NEVER,
    undefined,
    () => ({ v: 1, self: "solo-host", pending: [join("alone")] }),
  );
  try {
    await solo.settled();
    expect(nonces((await read(session)).value)).toEqual(["alone", "here"]);
    expect(first.waitsElsewhere("alone")).toBe(true);
  } finally {
    await first.stop();
    await solo.stop();
    await session.dispose();
  }
});
