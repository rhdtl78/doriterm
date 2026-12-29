// What the SDK takes from the reader it runs on a machine, whose copy there may be another version.
import { expect, test } from "bun:test";
import { toBase64, type Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { readSessions } from "../src/session-records.ts";

const readFrom = async (session: Raw) => {
  const rpc: Rpc = async () => ({
    code: 0,
    stdout: toBase64(JSON.stringify([session])),
    stderr: "",
  });
  return (await readSessions(rpc, undefined, "local", { record: "/s.jsonl" }))[0]?.blocked;
};

test("a session counts as waiting on a later question unless the reader says it does not", async () => {
  const session = { path: "/s.jsonl", thread: "s1", holds: [], open: [] };
  expect(await readFrom({ ...session, blocked: false })).toBe(false);
  expect(await readFrom({ ...session, blocked: true })).toBe(true);
  expect(await readFrom(session)).toBe(true);
  expect(await readFrom({ ...session, blocked: "false" })).toBe(true);
});
