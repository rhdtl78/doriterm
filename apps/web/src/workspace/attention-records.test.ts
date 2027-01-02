import type { Session } from "../roster/session.ts";
import { describe, expect, test } from "bun:test";
import { agentStatus } from "./attention.ts";
import { agentGroups } from "./sidebar-model.ts";

const section = (terminals: readonly Session[], key: string): string[] =>
  agentGroups(terminals, 0, "status")
    .find((group) => group.key === key)
    ?.agents.map((agent) => agent.id) ?? [];

const session = (fields: Partial<Session> = {}): Session => ({
  address: "t1",
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/work/doriface",
  labels: {},
  screen: "exact",
  state: "live",
  ...fields,
});

const claude = (fields: Partial<Session>): Session =>
  session({ argv: ["claude"], reported: true, ...fields, status: fields.status ?? null });

describe("an agent's other 7501 records (#3539)", () => {
  test.each([
    [
      "a tool's record working under an idle root",
      { status: { state: "idle" }, records: { tool: { state: "working" } } },
      "working",
    ],
    ["a record working with no root record", { records: { sub: { state: "working" } } }, "working"],
    [
      "a record blocked under an idle root",
      { status: { state: "idle" }, records: { ask: { state: "blocked" } } },
      "blocked",
    ],
    [
      "a root working whose tool record went idle",
      { status: { state: "working" }, records: { tool: { state: "idle" } } },
      "working",
    ],
    [
      "a root blocked while a tool record works",
      { status: { state: "blocked" }, records: { tool: { state: "working" } } },
      "blocked",
    ],
    [
      "an idle root with only finished records",
      { status: { state: "idle" }, records: { a: { state: "done" }, b: { state: "idle" } } },
      "idle",
    ],
    ["a done root with a record idle", { status: { state: "done" }, records: { tool: { state: "idle" } } }, "done"],
  ] as const)("%s -> %s", (_name, fields, expected) => {
    expect(agentStatus(claude(fields))).toBe(expected);
  });

  test("the sidebar lists an agent whose tool record works under Working, never Idle", () => {
    const terminals = [claude({ status: { state: "idle" }, records: { tool: { state: "working" } } })];
    expect(section(terminals, "working")).toEqual(["t1"]);
    expect(section(terminals, "idle")).toEqual([]);
  });
});

describe("a known agent that has sent no 7501 report (#3539)", () => {
  test("reads unknown, not a confident idle, and is listed under Unknown", () => {
    const terminals = [session({ argv: ["claude"] })];
    expect(agentStatus(terminals[0] ?? session())).toBe("unknown");
    expect(section(terminals, "unknown")).toEqual(["t1"]);
    expect(section(terminals, "idle")).toEqual([]);
  });

  test("a bare shell that never reported is still idle, and one that reported and went quiet is idle", () => {
    expect(agentStatus(session())).toBe("idle");
    expect(agentStatus(session({ argv: ["claude"], reported: true, status: null }))).toBe("idle");
  });
});
