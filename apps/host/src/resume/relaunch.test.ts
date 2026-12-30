import { afterEach, expect, test } from "bun:test";
import { openedByAgent } from "@doriface/protocol";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnsweringCore } from "../testing/answering-core.ts";
import { type ResumeRecord, ResumeStore } from "./records.ts";
import { resumeWatch } from "./resume-watch.ts";

/** Whose terminal it is after the core lost it and the host started its program again. */

const TOKEN = "t".repeat(22);
const RECORD: ResumeRecord = {
  argv: ["claude", "--resume", "x"],
  cwd: undefined,
  cwdReported: false,
  pid: 42,
  started: "x",
  firstProcess: true,
  time: 1,
  uid: process.getuid?.() ?? -1,
};
type Facts = { readonly name: string | null; readonly template?: string; readonly parent?: string };
type Started = { readonly name: string | null; readonly argv: readonly string[] };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    // oxlint-disable-next-line no-await-in-loop -- the watch stops before its folder goes
    await cleanup();
  }
});
const stateDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "relaunch-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const row = (address: string, facts: object) => ({
  address,
  argv: ["claude"],
  labels: {},
  cwd: "/",
  state: "live",
  created_ms: 1,
  screen: "",
  cols: 80,
  rows: 24,
  ...facts,
});

/** A watch over a core that holds `there`, and what the host started on it. */
function watchOver(dir: string, there: Readonly<Record<string, object>>) {
  const terminals = new Map(Object.entries(there).map(([address, facts]) => [address, row(address, facts)]));
  const started: Started[] = [];
  const watched = Promise.withResolvers<void>();
  let channel = 10;
  const of = (params: unknown) => terminals.get(String(Reflect.get(Object(params), "terminal")));
  const core = new AnsweringCore({
    "events.subscribe": { channel: 5, seq: 0, terminals: [] },
    "terminal.list": () => ({ terminals: [...terminals.values()] }),
    "terminal.get": (params) => of(params) ?? {},
    "terminal.attach": (params) => ({ channel: (channel += 1), terminal: of(params) }),
    "terminal.send": () => ({ started: true, turn: 1 }),
    // As a core answers a run: no parent, and no template, since argv names none.
    "terminal.run": (params) => {
      const name: unknown = Reflect.get(Object(params), "name");
      const argv: unknown = Reflect.get(Object(params), "argv");
      const made = {
        name: typeof name === "string" ? name : null,
        argv: Array.isArray(argv) ? argv.map(String) : ["/bin/bash"],
      };
      started.push(made);
      const address = `n${started.length}`;
      terminals.set(address, row(address, made));
      return terminals.get(address);
    },
  });
  const resume = resumeWatch({
    core: { hc: "hc" },
    stateDir: dir,
    program: "doriterm-host",
    shell: "/bin/bash",
    log: () => undefined,
    link: () => core,
    onWatching: () => watched.resolve(),
  });
  cleanups.push(() => resume.stop());
  return { resume, started, watched: watched.promise };
}

/** The program of `t1` reported how to resume it, and then the core went away with the terminal. */
const loseIt = (dir: string, record: ResumeRecord = RECORD): void => {
  expect(ResumeStore.open(join(dir, "resume")).accept("t1", record)).toBe("accepted");
};

/** `t1`, started with these facts, watched, lost and started again: what the core then shows of it. */
async function startedAgain(facts: Facts, record?: ResumeRecord): Promise<Started> {
  const dir = stateDir();
  const before = watchOver(dir, { t1: facts });
  before.resume.started({ address: "t1", token: TOKEN, name: facts.name, env: {} });
  await before.watched;
  await before.resume.stop();
  loseIt(dir, record);
  const after = watchOver(dir, {});
  await after.resume.ensure();
  const [again, ...more] = after.started;
  if (again === undefined || more.length > 0) throw new Error(`started ${after.started.length} times`);
  return again;
}

test.each([
  ["its first process", RECORD],
  ["typed at its shell", { ...RECORD, firstProcess: false }],
])("a template a person started, %s, is still no agent's once it is back", async (_, record) => {
  const facts = { name: "claude", template: "claude" };
  expect(openedByAgent(row("t1", facts))).toBe(false);
  const again = await startedAgain(facts, record);
  expect(again.name).toMatch(/^restored-[0-9a-f]{12}$/);
  expect(openedByAgent(again)).toBe(false);
});

test.each([
  ["with a name", { name: "review" }, /^spawned-review$/],
  ["with hc's longest name", { name: "r".repeat(32) }, /^spawned-r{24}$/],
  ["from a template", { name: "review", template: "claude", parent: "t9" }, /^spawned-review$/],
  ["our tools named", { name: "spawned-0a1b2c3d4e5f" }, /^spawned-0a1b2c3d4e5f$/],
])("an agent's own, %s, stays the agent's", async (_, facts, name) => {
  for (const record of [RECORD, { ...RECORD, firstProcess: false }]) {
    // oxlint-disable-next-line no-await-in-loop -- one after another
    const again = await startedAgain(facts, record);
    expect(again.name).toMatch(name);
    expect(openedByAgent(again)).toBe(true);
  }
});

test("one the app opened keeps the name its pane finds it by", async () => {
  expect((await startedAgain({ name: "opened-0a1b2c" })).name).toBe("opened-0a1b2c");
});

test("one from a file of an earlier host is no agent's, also when this host watched it live meanwhile", async () => {
  const dir = stateDir();
  const store = ResumeStore.open(join(dir, "resume"));
  store.track("t1", { token: TOKEN, name: "claude", env: {} });
  const file = join(dir, "resume", "resume.json");
  writeFileSync(file, readFileSync(file, "utf8").replace(/,\s*"byAgent":\s*false/, ""));
  expect(readFileSync(file, "utf8")).not.toContain("byAgent");
  // An earlier host brought it back under the template's name, so the core now shows a name of its own.
  const live = watchOver(dir, { t1: { name: "claude" } });
  await live.resume.ensure();
  await live.watched;
  await live.resume.stop();
  loseIt(dir);
  const after = watchOver(dir, {});
  await after.resume.ensure();
  expect(after.started.map(({ name }) => name)).toEqual([expect.stringMatching(/^restored-/)]);
});
