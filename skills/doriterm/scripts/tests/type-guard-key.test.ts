// A keyed send that the look before typing refuses has typed nothing, so its key is free for the next try.
import { expect, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import { rawOf, text, type Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { terminalHandle } from "../src/terminal-handle.ts";
import { lookBeforeTyping } from "../src/type-guard.ts";
import { codeOf } from "./support/waiting-machine.ts";

/** A core with one terminal whose program waits, or whose screen fails to come, until it is `idle`. */
const core = (screen: () => Promise<Raw>) => {
  const typed: string[] = [];
  const labels: Record<string, string> = {};
  let status: Raw = { app: "claude-code", state: "blocked", kind: "permission" };
  const rpc: Rpc = async (method, params = {}) => {
    if (method === "terminal.label")
      for (const [key, value] of Object.entries(rawOf(params["labels"])))
        if (value === "") delete labels[key];
        else labels[key] = String(value);
    if (method === "terminal.read") return screen();
    if (method === "terminal.send") {
      typed.push(text(params, "text") ?? "");
      return { started: true, turn: 1 };
    }
    return {
      address: "t3",
      name: "lane",
      state: "live",
      status,
      labels: { ...labels },
      argv: ["claude"],
      cwd: "/w",
    };
  };
  return {
    term: terminalHandle(lookBeforeTyping(rpc), "t3"),
    typed,
    idle: () => void (status = { state: "idle" }),
  };
};

test("a key refused while a person is asked types once the program goes on", async () => {
  const { term, typed, idle } = core(async () => ({ text: "Continue?" }));
  expect(await codeOf(term.send("next", { key: "a.1" }))).toBe("person_only");
  idle();
  expect(await term.send("next", { key: "a.1" })).toMatchObject({ duplicate: false });
  expect(typed).toEqual(["next"]);
});

test.each(["hc_timeout", "hc_failed", "bad_reply"] as const)(
  "a look that ends in %s says that nothing was typed, and frees the key",
  async (code) => {
    let fails = true;
    const { term, typed, idle } = core(async () => {
      if (fails) throw new DoritermError(code, "hc terminal.read: no reply", "call it again");
      return { text: "❯ " };
    });
    idle();
    expect(await codeOf(term.send("next", { key: "a.1" }))).toBe("screen_unread");
    fails = false;
    expect(await term.send("next", { key: "a.1" })).toMatchObject({ duplicate: false });
    expect(typed).toEqual(["next"]);
  },
);
