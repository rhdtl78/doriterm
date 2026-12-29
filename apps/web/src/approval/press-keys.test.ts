import { afterEach, describe, expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { shareScreen } from "../terminal/mirrored-screens.ts";
import { pasteLine, pressKeys } from "./press-keys.ts";

let take: (() => void) | undefined;
afterEach(() => {
  take?.();
  take = undefined;
});

/** A connection that keeps its calls, and a terminal open at `address` that keeps what is typed into it. */
function open(address: string, { up = true, draws = true } = {}) {
  const calls: unknown[] = [];
  const typed: unknown[] = [];
  const written = new Set<() => void>();
  const connection = {
    call: async (method: string, params: object) => void calls.push([method, params]),
  } as unknown as HcConnection;
  take = shareScreen(address, {
    text: () => "",
    cursorRow: () => undefined,
    idle: async () => undefined,
    onWritten: (listener) => (written.add(listener), () => written.delete(listener)),
    type: (data, as) => {
      if (!up) return false;
      typed.push([data, as]);
      if (draws && as === "paste") queueMicrotask(() => written.forEach((each) => each()));
      return true;
    },
  });
  return { connection, calls, typed };
}

describe("a terminal behind another machine", () => {
  test("takes the agent's keys through the terminal this page has open, not by a call", async () => {
    const { connection, calls, typed } = open("box/t3");
    await pressKeys(connection, "box/t3", ["1", "right", "enter"]);
    await pressKeys(connection, "box/t3", ["esc"]);
    expect([typed, calls]).toEqual([
      [
        ["1\u001B[C\r", "keys"],
        ["\u001B", "keys"],
      ],
      [],
    ]);
  });

  test.each([
    ["that draws it", true],
    ["that draws nothing", false],
  ])("takes a line of text, then its Enter, for a program %s", async (_, draws) => {
    const { connection, calls, typed } = open("box/t3", { draws });
    await pasteLine(connection, "box/t3", "Use line 4");
    expect([typed, calls]).toEqual([
      [
        ["Use line 4", "paste"],
        ["\r", "keys"],
      ],
      [],
    ]);
  });

  test("gets nothing while its line is not up, and the answer says so", async () => {
    const { connection, calls, typed } = open("box/t3", { up: false });
    await expect(pressKeys(connection, "box/t3", ["1"])).rejects.toThrow("not up");
    await expect(pasteLine(connection, "box/t3", "x")).rejects.toThrow("not up");
    expect([typed, calls]).toEqual([[], []]);
  });

  test("that this page does not have open is asked by a call", async () => {
    const { connection, calls, typed } = open("box/t3");
    await pressKeys(connection, "box/t4", ["1"]);
    expect([typed, calls]).toEqual([[], [["terminal.keys", { terminal: "box/t4", keys: ["1"] }]]]);
  });
});

test("a terminal of the machine this page is connected to takes calls, as before", async () => {
  const { connection, calls, typed } = open("t3");
  await pressKeys(connection, "t3", ["1"]);
  await pasteLine(connection, "t3", "Use line 4");
  expect(typed).toEqual([]);
  expect(calls).toEqual([
    ["terminal.keys", { terminal: "t3", keys: ["1"] }],
    ["terminal.send", { terminal: "t3", text: "Use line 4", force: true }],
  ]);
});
