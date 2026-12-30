// Every typed call looks at the terminal first (src/type-guard.ts), judged by the app's own readers.
import { describe, expect, test } from "bun:test";
import { coreError, DoritermError } from "../src/errors.ts";
import { text, type Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { lookBeforeTyping } from "../src/type-guard.ts";
import {
  blocked,
  CHOICE,
  CODEX_KEY,
  OWN_WORDS,
  PASTE_CODE,
  PERMISSION,
  SIGN_IN_MENU,
} from "./support/asked-screens.ts";

const core = (status: Raw | undefined, screen: string | undefined) => {
  const calls: string[] = [];
  const rpc: Rpc = async (method, params = {}) => {
    calls.push(method);
    if (method === "terminal.get")
      return {
        address: text(params, "terminal"),
        state: "live",
        turn: 1,
        ...(status && { status }),
      };
    if (method === "terminal.read") return screen === undefined ? {} : { text: screen };
    return { typed: true };
  };
  return { rpc: lookBeforeTyping(rpc), calls };
};
const outcome = (call: Promise<unknown>): Promise<string> =>
  call.then(
    () => "typed",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );
const TYPED: readonly (readonly [string, Raw])[] = [
  ["terminal.send", { terminal: "t3", text: "yes", force: true }],
  ["terminal.send", { terminal: "box/t3", text: "yes" }],
  ["terminal.keys", { terminal: "t3", keys: ["enter"] }],
];

describe("a terminal where a person is asked gets nothing", () => {
  test.each([
    ["a permission", blocked("claude-code", "permission"), PERMISSION],
    ["a permission called a question", blocked("claude-code", "question"), PERMISSION],
    ["a whole question to choose from", blocked("claude-code", "question"), CHOICE],
    ["a permission of a program that says it is idle", { app: "omo", state: "idle" }, PERMISSION],
    ["a sign-in", blocked("codex", "auth"), "Paste code here"],
    ["a question of a program no reader knows", blocked("omo", "question"), "Continue? [Y/n]"],
    ["no reason named", blocked("omo"), "Continue? [Y/n]"],
    ["Claude's place for a code, idle", { app: "claude-code", state: "idle" }, PASTE_CODE],
    ["Claude's sign-in menu, idle", { app: "claude-code", state: "idle" }, SIGN_IN_MENU],
    ["Claude's place for a code, no status", undefined, PASTE_CODE],
    ["Codex's place for a key, idle", { app: "codex", state: "idle" }, CODEX_KEY],
    [
      "a code asked for on one line, idle",
      { app: "claude-code", state: "idle" },
      "Paste code here if prompted >",
    ],
    ["a state nobody knows", { app: "claude-code", state: "asking" }, "❯ "],
    ["own words in the answer, idle", { app: "claude-code", state: "idle" }, OWN_WORDS],
    ["own words in the answer", blocked("claude-code", "question"), OWN_WORDS],
  ])("%s", async (_, status, screen) => {
    for (const [method, params] of TYPED) {
      const { rpc, calls } = core(status, screen);
      // oxlint-disable-next-line no-await-in-loop -- one call after the other
      expect(await outcome(rpc(method, params))).toBe("person_only");
      expect(calls).not.toContain(method);
    }
  });

  test("nor does one whose screen the core does not give", async () => {
    const { rpc, calls } = core(undefined, undefined);
    expect(await outcome(rpc("terminal.keys", { terminal: "t3", keys: ["enter"] }))).toBe(
      "screen_unread",
    );
    expect(calls).not.toContain("terminal.keys");
  });
});

test("an idle agent and a shell take what is typed", async () => {
  for (const [status, screen] of [
    [{ app: "claude-code", state: "idle" }, "❯ "],
    [undefined, "~/work $ "],
  ] as const)
    for (const [method, params] of TYPED)
      // oxlint-disable-next-line no-await-in-loop -- one call after the other
      expect(await outcome(core(status, screen).rpc(method, params))).toBe("typed");
});

describe("several keys of one call", () => {
  /** A terminal whose screen a key may change; each call is kept with its params as they were. */
  const drawn = (after: (pressed: number) => unknown) => {
    const pressed: unknown[] = [];
    const looks: number[] = [];
    let screen: unknown = { text: "❯ " };
    const rpc: Rpc = async (method, params = {}) => {
      if (method === "terminal.get")
        return { state: "live", status: { app: "claude-code", state: "idle" } };
      if (method === "terminal.read") {
        looks.push(pressed.length);
        return screen;
      }
      pressed.push(params["keys"]);
      screen = after(pressed.length);
      return { turn: pressed.length };
    };
    return { rpc: lookBeforeTyping(rpc, async () => {}), pressed, looks };
  };
  const said = (call: Promise<unknown>) =>
    call.then(String, (error: unknown) =>
      error instanceof DoritermError ? [error.code, error.message] : error,
    );

  test("go in one by one, each after a look, and the last reply is the answer", async () => {
    const { rpc, pressed, looks } = drawn(() => ({ text: "❯ " }));
    expect(await rpc("terminal.keys", { terminal: "t3", keys: ["up", "enter", "1"] })).toEqual({
      turn: 3,
    });
    expect(pressed).toEqual([["up"], ["enter"], ["1"]]);
    expect(looks).toEqual([0, 1, 2]);
  });

  test("end where a person is asked or the screen is gone, and say how many went in", async () => {
    for (const [next, code] of [
      [{ text: PERMISSION }, "person_only"],
      [{}, "screen_unread"],
    ] as const) {
      const { rpc, pressed } = drawn(() => next);
      const call = rpc("terminal.keys", { terminal: "t3", keys: ["enter", "1", "enter"] });
      // oxlint-disable-next-line no-await-in-loop -- one call after the other
      expect(await said(call)).toEqual([code, expect.stringContaining("1 of 3 keys went in")]);
      expect(pressed).toEqual([["enter"]]);
    }
  });
});

test.each(["terminal.get", "terminal.keys"])(
  "an error of %s after a key went in says so",
  async (failing) => {
    let pressed = 0;
    const rpc: Rpc = async (method) => {
      if (pressed === 1 && method === failing) throw coreError("not_found", "no t3");
      if (method === "terminal.keys") pressed += 1;
      return method === "terminal.get" ? { state: "live" } : { text: "❯ " };
    };
    const call = lookBeforeTyping(rpc, async () => {})("terminal.keys", {
      terminal: "t3",
      keys: ["up", "enter"],
    });
    await expect(call).rejects.toThrow("1 of 2 keys went in");
  },
);

test("what is looked at is what is sent, whatever the caller does with its params meanwhile", async () => {
  const looked: unknown[] = [];
  const sent: Raw[] = [];
  const params = { terminal: "t3", text: "hello" };
  const rpc: Rpc = async (method, given = {}) => {
    if (method === "terminal.send") return void sent.push(given);
    looked.push(given["terminal"]);
    params.terminal = "t9";
    params.text = "yes";
    return method === "terminal.get" ? { state: "live" } : { text: "❯ " };
  };
  await lookBeforeTyping(rpc)("terminal.send", params);
  expect([looked, sent]).toEqual([["t3", "t3"], [{ terminal: "t3", text: "hello" }]]);
});

test("a status that names no state counts as waiting, and a reply without a terminal's state is no look", async () => {
  const waiting = core({ app: "omo" }, "~/work $ ");
  expect(await outcome(waiting.rpc("terminal.send", { terminal: "t3", text: "x" }))).toBe(
    "person_only",
  );
  const rpc = lookBeforeTyping(async (method) =>
    method === "terminal.read" ? { text: "$ " } : {},
  );
  expect(await outcome(rpc("terminal.send", { terminal: "t3", text: "x" }))).toBe("screen_unread");
});

test("every other call passes without a look, interrupt among them", async () => {
  const { rpc, calls } = core(blocked("claude-code", "permission"), PERMISSION);
  await rpc("terminal.interrupt", { terminal: "t3" });
  await rpc("terminal.read", { terminal: "t3" });
  expect(calls).toEqual(["terminal.interrupt", "terminal.read"]);
});
