import { describe, expect, test } from "bun:test";
import { DEFAULT_PUSH_PREFS, migrateMuted, muteKey, routeCores } from "@doriface/protocol";
import { wanted } from "./notice-wanted.ts";

// #2567: core A lists core B as "box", B lists A as "studio". A mute is a choice about machine B, kept by B's permanent
// core id, so it holds whichever of the two hosts the page and its notices go through.
const A = "core-a";
const B = "core-b";
const throughA = routeCores(A, [{ name: "box", id: B }]);
const throughB = routeCores(B, [{ name: "studio", id: A }]);
const done = (terminal: string, machine: string | undefined) => ({ terminal, machine, kind: "done" as const });

describe("a notification mute is the machine's, not the route's", () => {
  const mutedB = { ...DEFAULT_PUSH_PREFS, muted: [muteKey(B)] };

  test("going through A, B's agents are muted and A's are heard", () => {
    expect(wanted(done("box/t1", "box"), mutedB, null, throughA)).toBe(false);
    expect(wanted(done("t1", undefined), mutedB, null, throughA)).toBe(true);
  });

  test("going through B, B's own agents are still muted and A's are still heard", () => {
    expect(wanted(done("t1", undefined), mutedB, null, throughB)).toBe(false);
    expect(wanted(done("studio/t1", "studio"), mutedB, null, throughB)).toBe(true);
  });

  test("a machine the route does not list yet is heard, never taken for another", () => {
    expect(wanted(done("lab/t1", "lab"), mutedB, null, throughA)).toBe(true);
  });
});

describe("mutes kept before the permanent ids", () => {
  test("are read as the host that holds them named its machines, and then hold through every host", () => {
    const migrated = migrateMuted(["machine:box"], throughA);
    expect(migrated).toEqual([muteKey(B)]);
    const prefs = { ...DEFAULT_PUSH_PREFS, muted: migrated };
    expect(wanted(done("t1", undefined), prefs, null, throughB)).toBe(false);
  });

  test("`local` is the holding host's own core", () => {
    expect(migrateMuted(["local", muteKey(A)], throughA)).toEqual([muteKey(A)]);
  });

  test("one naming a machine the holder does not list is kept and matches nothing", () => {
    const migrated = migrateMuted(["machine:gone"], throughA);
    expect(migrated).toEqual(["machine:gone"]);
    expect(wanted(done("t1", undefined), { ...DEFAULT_PUSH_PREFS, muted: migrated }, null, throughA)).toBe(true);
  });
});
