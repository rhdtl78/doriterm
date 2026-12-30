// term.accept(), and keys and send with { accept }: an option of a prompt by its exact label (src/accept-prompt.ts).
import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import type { Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { lookBeforeTyping } from "../src/type-guard.ts";
import { doritermSurface } from "../surface/index.ts";
import { runCli } from "../vendor/surface/cli.ts";
import { mcpHandler } from "../vendor/surface/mcp.ts";
import { blocked, CHOICE, idle, PASTE_CODE, PERMISSION } from "./support/asked-screens.ts";
import { codeOf, waitingMachine } from "./support/waiting-machine.ts";

const LEAVE = {
  address: "t1",
  name: "spawned-aa",
  status: blocked("claude-code", "permission"),
  screen: PERMISSION,
};
const CHOOSE = { ...LEAVE, status: blocked("claude-code", "question"), screen: CHOICE };
const TYPED_ROW = "Type something else";

describe("a terminal an agent opened", () => {
  test("accept presses the option's own key", async () => {
    using box = waitingMachine([LEAVE]);
    expect(await box.terminal("t1").accept("No")).toEqual({ terminal: "t1", labels: ["No"] });
    expect([box.pressed, box.typed]).toEqual([["t1:2"], []]);
  });

  test("a window whose last line is not known is refused by that line's name, in every form", async () => {
    const line = "tab to amend · ctrl+x z to do something new · esc to cancel";
    const screen = PERMISSION.replace("tab to amend · esc to cancel", line);
    using box = waitingMachine([{ ...LEAVE, screen }]);
    const term = box.terminal("t1");
    for (const call of [
      () => term.accept("Yes"),
      () => term.keys("1", { accept: "Yes" }),
      () => box.api.answer("t1", "Yes"),
    ])
      // oxlint-disable-next-line no-await-in-loop -- one call after the other
      expect(await call().catch((error: unknown) => error)).toMatchObject({
        code: "person_only",
        message: `t1: what this terminal asks cannot be read whole: its last line "${line}" is not one Doriterm knows, so a person answers it; nothing was typed`,
      });
    expect([box.pressed, box.typed]).toEqual([[], []]);
  });

  test("keys with accept go in as they are, and only when they choose that option", async () => {
    using box = waitingMachine([LEAVE]);
    const term = box.terminal("t1");
    expect(await codeOf(term.keys("enter", { accept: "No" }))).toBe("usage");
    expect(await codeOf(term.keys("2", { accept: "Yes" }))).toBe("usage");
    expect(await codeOf(term.keys({ accept: "Yes" }, "1"))).toBe("usage");
    expect(await codeOf(term.keys("1"))).toBe("person_only");
    expect(box.pressed).toEqual([]);
    await term.keys("1", { accept: "Yes" });
    expect(box.pressed).toEqual(["t1:1"]);
  });

  test("send with accept types into the row it names, once that is open", async () => {
    const open = CHOICE.replace("  ❯ 1. Postgres", "    1. Postgres").replace(
      "    3. Type",
      "  ❯ 3. Type",
    );
    using box = waitingMachine([
      { ...CHOOSE, then: { status: CHOOSE.status, statusMs: 1, screen: open } },
    ]);
    const term = box.terminal("t1");
    expect(await codeOf(term.send("MongoDB", { accept: "Postgres" }))).toBe("option_missing");
    expect(await codeOf(term.send("MongoDB", { accept: TYPED_ROW, key: "a.1" }))).toBe("usage");
    expect(await codeOf(term.send("x", { accept: TYPED_ROW, expect: { name: "other" } }))).toBe(
      "occupant_mismatch",
    );
    expect([box.pressed, box.typed]).toEqual([[], []]);
    expect(await term.send("MongoDB", { accept: TYPED_ROW })).toMatchObject({ started: true });
    expect([box.pressed, box.typed]).toEqual([["t1:3"], ["t1:MongoDB"]]);
  });

  test("a refusal says why, and that nothing was typed", async () => {
    using box = waitingMachine([LEAVE, { ...LEAVE, address: "t2", screen: PASTE_CODE }]);
    await expect(box.terminal("t1").accept("Sure")).rejects.toMatchObject({
      code: "option_missing",
      kind: "wrong_state",
      message: expect.stringMatching(/nothing was typed.*"Yes", "No"/),
    });
    await expect(box.terminal("t2").accept("Yes")).rejects.toMatchObject({ code: "person_only" });
    expect(await codeOf(box.terminal("t3").accept("Yes"))).toBe("not_found");
    expect(box.pressed).toEqual([]);
  });
});

test("a terminal a person opened, or nobody is known to have, takes no accept in any form", async () => {
  const { name: _name, ...LONE } = LEAVE;
  for (const opener of [{ name: "opened-aa" }, { name: "restored-1" }, { parent: "t0" }, {}]) {
    using box = waitingMachine([{ ...LONE, ...opener }]);
    const term = box.terminal("t1");
    for (const call of [
      () => term.accept("Yes"),
      () => term.keys("1", { accept: "Yes" }),
      () => term.send("x", { accept: "Yes" }),
    ])
      // oxlint-disable-next-line no-await-in-loop -- one call after the other
      expect(await codeOf(call())).toBe("person_only");
    expect([box.pressed, box.typed]).toEqual([[], []]);
  }
});

describe("the look before keys that carry a mark", () => {
  const core = (row: Raw, screen: string) => {
    const sent: Raw[] = [];
    const rpc: Rpc = async (method, params = {}) => {
      if (method === "terminal.get")
        return { address: "t1", state: "live", name: "spawned-aa", ...row };
      if (method === "terminal.read") return { text: screen };
      return void sent.push(params);
    };
    return { rpc: lookBeforeTyping(rpc), sent };
  };
  const shown = { status: LEAVE.status, status_ms: 1, turn: 0 };
  const asked = { ...shown, turn: 1 };
  const MARK = {
    labels: ["Yes"],
    prompt: expect.stringMatching(/^1\.0\.[0-9a-f]{16}$/),
    asked: expect.stringMatching(/^[0-9a-f]{16}$/),
  };

  test("sends them to another machine with the mark, and to this one's core without it", async () => {
    using box = waitingMachine([LEAVE, { ...LEAVE, address: "box/t1" }]);
    await box.terminal("t1").accept("Yes");
    await box.terminal("box/t1").accept("Yes");
    expect(box.pressed).toEqual(["t1:1", "box/t1:1"]);
    expect(box.marks).toEqual([undefined, MARK]);
  });

  test("keeps back what does not fit the screen", async () => {
    using box = waitingMachine([{ ...LEAVE, address: "box/t1" }]);
    await box.terminal("box/t1").accept("Yes");
    const keys = { terminal: "t1", keys: ["1"], accept: box.marks[0] };
    const fitting = core(shown, PERMISSION);
    await fitting.rpc("terminal.keys", keys);
    expect(fitting.sent).toEqual([{ terminal: "t1", keys: ["1"] }]);
    for (const [row, screen, params, code] of [
      [shown, PERMISSION, { ...keys, keys: ["2"] }, "not_open"],
      [shown, PERMISSION, { ...keys, keys: ["1", "enter"] }, "not_open"],
      [asked, PERMISSION, keys, "not_open"],
      [shown, PERMISSION.replace("probe-a", "probe-b"), keys, "not_open"],
      [{ status: idle("claude-code") }, "❯ ", keys, "not_open"],
      [{ ...shown, name: "opened-aa" }, PERMISSION, keys, "person_only"],
      [shown, PASTE_CODE, keys, "person_only"],
      [shown, PERMISSION, { ...keys, accept: "Yes" }, "usage"],
    ] as const) {
      const { rpc, sent } = core(row, screen);
      // oxlint-disable-next-line no-await-in-loop -- one call after the other
      expect(await codeOf(rpc("terminal.keys", params))).toBe(code);
      expect(sent).toEqual([]);
    }
  });
});

test("the command line and the MCP server accept by label", async () => {
  using box = waitingMachine([LEAVE, { ...LEAVE, address: "t2" }]);
  const surface = doritermSurface(connect({ rpc: box.rpc }));
  const said: string[] = [];
  const say = (text: string) => void said.push(text);
  const cli = (address: string, option: string) =>
    runCli(surface, ["terminals", "accept", "--address", address, "--option", option], {
      out: say,
      err: say,
    });
  expect(await cli("t1", "Sure")).toBe(1);
  expect(said.join("\n")).toContain('no option "Sure"');
  expect(box.pressed).toEqual([]);
  expect(await cli("t1", "Yes")).toBe(0);
  const tools = mcpHandler(surface).tools.map((tool) => tool.name);
  expect(tools).toContain("terminals_accept");
  expect(mcpHandler(surface, { readOnly: true }).tools.map((tool) => tool.name)).not.toContain(
    "terminals_accept",
  );
  expect(box.pressed).toEqual(["t1:1"]);
});
