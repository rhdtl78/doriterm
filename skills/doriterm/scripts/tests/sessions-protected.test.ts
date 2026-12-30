import { expect, test } from "bun:test";
import type { Raw } from "../src/json.ts";
import { sessionsApi } from "../src/sessions.ts";
import { isAgents } from "../src/shown-terminal.ts";
import { depsFor, fakeCore, space, tab } from "./support/fake-core.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { stoppedRows } from "./support/stopped-rows.ts";

const withTheirs = () => {
  const removed: unknown[] = [];
  const row = (address: string, name: string) =>
    terminalRow(address, { name, argv: ["omo"], state: "finished", reason: "server_stop" });
  const core = fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-own", "own", "t4"), tab("tb-lane", "lane", "t5")])],
    answers: {
      ...stoppedRows(() => [row("t4", "opened-abc"), row("t5", "lane")]),
      "terminal.run": () => terminalRow("t9"),
      "terminal.rm": (params) => {
        removed.push(params["terminal"]);
        return { removed: params["terminal"] };
      },
    },
  });
  return { core, removed, sessions: sessionsApi(depsFor(core), undefined) };
};

test("the person's own is listed as protected; restore leaves it and its tab alone, and does the rest", async () => {
  const { core, sessions } = withTheirs();

  expect((await sessions.list()).map((each) => each.protected)).toEqual([true, false]);
  expect(await sessions.restore(["t4", "t5"])).toMatchObject([
    { stopped: "t4", address: null, placed: false, error: { code: "protected" } },
    { stopped: "t5", address: "t9", placed: true },
  ]);
  expect(core.calls().filter((call) => call.method === "terminal.run")).toHaveLength(1);
  expect(core.value()).toMatchObject({ spaces: [{ tabs: [tab("tb-own", "own", "t4"), {}] }] });
});

test("dismiss refuses the person's own before any record goes", async () => {
  const { removed, sessions } = withTheirs();

  await expect(sessions.dismiss(["t5", "t4"])).rejects.toMatchObject({ code: "protected" });

  expect(removed).toEqual([]);
});

test("the person's words let both act on their own, and its name goes on saying whose it is", async () => {
  const { core, removed, sessions } = withTheirs();
  const asked = "bring my shell back";

  expect(await sessions.restore(["t4"], { asked })).toMatchObject([
    { address: "t9", placed: true },
  ]);
  const [started] = core.calls().filter((call) => call.method === "terminal.run");
  expect(started?.params).toMatchObject({ name: expect.stringMatching(/^restored-[0-9a-f]{12}$/) });
  await sessions.dismiss(["t4"], { asked });

  expect(removed).toEqual(["t4"]);
  await expect(sessions.restore(["t4"], { asked: " " })).rejects.toMatchObject({ kind: "usage" });
});

test("a template a person started, restored by an agent, is still not the agent's; an agent's own is", async () => {
  const runs: Raw[] = [];
  const stopped = (address: string, facts: Raw) =>
    terminalRow(address, { argv: ["claude"], state: "finished", reason: "server_stop", ...facts });
  const core = fakeCore({
    answers: {
      ...stoppedRows(() => [
        stopped("t4", { name: "claude", template: "claude" }),
        stopped("t5", { name: null }),
        stopped("t6", { name: "review" }),
      ]),
      "terminal.run": (params) => {
        runs.push(params);
        return terminalRow(`t1${runs.length}`);
      },
    },
  });
  await sessionsApi(depsFor(core), "t9").restore(["t4", "t5", "t6"]);
  // The core records who restored it as its parent.
  const whose = runs.map((run) => isAgents({ ...run, parent: "t9" }));
  expect(whose).toEqual([false, false, true]);
});
