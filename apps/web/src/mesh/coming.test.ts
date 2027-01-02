import type { MeshMemberStatus, MeshStatus, MeshStuckReason } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { comingMachines, comingSince } from "./coming.ts";

const member = (hostId: string, over: Partial<MeshMemberStatus> = {}): MeshMemberStatus => ({
  hostId,
  kind: "machine",
  name: hostId,
  localName: hostId,
  fingerprint: null,
  admittedBy: null,
  overCap: false,
  line: "absent",
  lineReason: null,
  helloCoreId: null,
  replacedMachine: null,
  presence: false,
  lastSync: null,
  owed: 0,
  gate: null,
  witnessPool: [],
  witnessAsk: null,
  unreachableSince: null,
  revokeSuggested: false,
  ...over,
});
const refused = (refusals: number): Partial<MeshMemberStatus> => ({
  line: "unreachable",
  gate: { kind: "offline", refusals, nextProbeAt: "2026-12-30T00:00:00Z" },
});
const status = (members: readonly MeshMemberStatus[], over: Partial<MeshStatus> = {}): MeshStatus => ({
  v: 1,
  meshId: "m",
  self: "me",
  generation: 1,
  sync: "ok",
  stuck: [],
  members,
  revoked: [],
  removed: [],
  notices: [],
  pending: [],
  budget: { waiting: 0, halvedUntil: null },
  uplink: { state: "up", since: "2026-12-30T00:00:00Z", reason: null },
  ...over,
});
const names = (value: MeshStatus | undefined) => comingMachines(value).map(({ name }) => name);

test("a computer is coming while its line is still to be put up, and is offline once the next try is minutes away", () => {
  const members = [
    member("me", { line: "self" }),
    member("new"),
    member("dialing", { line: "connecting" }),
    member("third", refused(3)),
    member("fourth", refused(4)),
    member("there", { line: "connected" }),
    member("login", { line: "needs_login" }),
    member("phone", { kind: "client" }),
  ];
  expect(comingMachines(status(members))).toEqual([
    { hostId: "new", name: "new", listed: false },
    { hostId: "dialing", name: "dialing", listed: true },
    { hostId: "third", name: "third", listed: true },
  ]);
});

test("one the host cannot add for a reason of its own is not coming", () => {
  const taken: MeshStuckReason = { kind: "name_taken", name: "new", member: "new" };
  expect(names(status([member("new"), member("other")], { stuck: [taken] }))).toEqual(["other"]);
});

test("nothing is coming while the host is off the relay, out of the mesh, or says nothing of itself", () => {
  const off = { state: "reconnecting", since: "2026-12-30T00:00:00Z", reason: "1006" } as const;
  expect(names(status([member("new")], { uplink: off }))).toEqual([]);
  expect(names(status([member("new")], { stuck: [{ kind: "possibly_revoked" }] }))).toEqual([]);
  expect(names(undefined)).toEqual([]);
});

test("one that stays coming keeps its start, and one that comes again starts anew", () => {
  const [a, b] = comingMachines(status([member("a"), member("b")]));
  if (a === undefined || b === undefined) throw new Error("two are coming");
  const first = comingSince(new Map(), [a], 1);
  expect([...comingSince(first, [a, b], 5)]).toEqual([
    ["a", 1],
    ["b", 5],
  ]);
  expect([...comingSince(comingSince(first, [], 5), [a], 9)]).toEqual([["a", 9]]);
});
