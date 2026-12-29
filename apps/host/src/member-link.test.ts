import { encodeFrame, FrameKind, HcRpcError, HEADER_BYTES, RPC_CHANNEL } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutLateInput } from "./late-input/late-input.ts";
import type { Link } from "./link.ts";
import { FILE_SCRIPTS } from "./mcp/file-tools.ts";
import { judgeCall, MAX_KEYS, memberLink, type OwnState, typedBy, withoutNotes } from "./member-link.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "dh-own-")));
const own = join(root, "work", "unusual");
mkdirSync(own, { recursive: true });
writeFileSync(join(own, "host-keys.json"), "{}");
symlinkSync(own, join(root, "link"), "junction");
const state: OwnState = { dirs: [own], place: { platform: process.platform, home: root, cwd: tmpdir() } };
const judge = (method: string, params: object) => judgeCall({ id: 1, method, params }, state);
const script = (text: string, ...values: readonly string[]) => ({ argv: ["sh", "-c", text, "sh", ...values] });

test("a file command from another machine for this host's own folder is refused, by whatever path", () => {
  for (const path of [
    join(own, "host-keys.json"),
    join(root, "link", "host-keys.json"),
    // Not there yet: the nearest folder that is decides.
    join(own, "new", "file.json"),
    // A relative path starts at the home folder, or at the call's own.
    "work/unusual/host-keys.json",
    "~/link",
  ]) {
    for (const method of ["file.read", "file.write", "file.edit"])
      expect([method, path, judge(method, { path })]).toEqual([method, path, "refused"]);
    for (const text of FILE_SCRIPTS)
      expect([path, judge("machine.exec", script(text, path))]).toEqual([path, "refused"]);
  }
  expect(judge("file.read", { path: "host-keys.json", cwd: own })).toBe("refused");
  // A core answers a call that names it as one without a name.
  expect(judge("file.read", { path: own, on: "this-machine" })).toBe("refused");
});

test("everything else passes as it came: other files, other commands", () => {
  for (const path of [join(root, "work", "notes.txt"), "work/new.txt", join(root, "work", "unusual-notes")])
    expect(judge("file.read", { path })).toBeUndefined();
  expect(judge("file.read", { path: "work/notes.txt", on: "third" })).toBeUndefined();
  expect(judge("machine.exec", { argv: ["cat", join(own, "host-keys.json")] })).toBeUndefined();
  expect(judge("machine.exec", { line: `cat ${own}` })).toBeUndefined();
  expect(judge("doc.get", { name: own })).toBeUndefined();
});

test("a search that starts above the folder leaves it out by its own name", () => {
  const call = script(FILE_SCRIPTS.grep, root, "word", "-i", "doriface-host", "herdr-core");
  expect(judge("machine.exec", { ...call, timeout: 60 })).toEqual({
    id: 1,
    method: "machine.exec",
    params: { ...script(FILE_SCRIPTS.grep, root, "word", "-i", "unusual", "unusual"), timeout: 60 },
  });
});

test.skipIf(process.platform === "win32")(
  "a search starts where its path leads: the .. after a link goes up from there",
  () => {
    mkdirSync(join(root, "work", "beside"));
    symlinkSync(join(root, "work", "beside"), join(root, "side"));
    const call = script(FILE_SCRIPTS.grep, "side/..", "word", "-s", "doriface-host", "herdr-core");
    expect(judge("machine.exec", call)).toEqual({
      id: 1,
      method: "machine.exec",
      params: script(FILE_SCRIPTS.grep, "side/..", "word", "-s", "unusual", "unusual"),
    });
  },
);

const text = (parts: readonly Uint8Array[]): string => parts.map((part) => new TextDecoder().decode(part)).join("");

/** A core that keeps what it is sent, and a link in front of it. */
function linked(
  asksPerson: (terminal: string) => Promise<boolean> = async () => false,
  press: (params: object) => Promise<void> = async () => {},
) {
  const sent: Uint8Array[] = [];
  let toClient: ((bytes: Uint8Array) => unknown) | undefined;
  let closed = false;
  const core: Link = {
    async send(bytes) {
      sent.push(bytes.slice());
    },
    onData: (handler) => void (toClient = handler),
    onClose: () => undefined,
    close: () => void (closed = true),
  };
  const logs: string[] = [];
  const link = memberLink(
    core,
    { own: state, asksPerson, press, pause: async () => {} },
    (said) => void logs.push(said),
  );
  const got: Uint8Array[] = [];
  link.onData((bytes) => void got.push(bytes.slice()));
  return {
    link,
    logs,
    fromCore: (bytes: Uint8Array) => void toClient?.(bytes),
    sent: () => text(sent.splice(0)),
    got: () => got.splice(0),
    isClosed: () => closed,
  };
}
const line = (value: object) => new TextEncoder().encode(`${JSON.stringify(value)}\n`);
const rpc = (value: object) =>
  encodeFrame(RPC_CHANNEL, FrameKind.Data, new TextEncoder().encode(JSON.stringify(value)));

test("the core never sees the refused call, and the answer goes between two of the core's frames", async () => {
  const { link, fromCore, sent, got } = linked();
  await link.send(line({ id: 0, method: "hello", params: { framed: true } }));
  fromCore(line({ id: 0, result: { framed: true } }));
  sent();
  got();
  const terminal = encodeFrame(7, FrameKind.Data, new Uint8Array(40).fill(65));
  fromCore(terminal.subarray(0, 20));
  const refused = rpc({ id: 5, method: "file.read", params: { path: own } });
  await link.send(refused.subarray(0, 12));
  await link.send(refused.subarray(12));
  await link.send(rpc({ id: 6, method: "file.read", params: { path: "work/notes.txt" } }));
  expect(sent()).toContain('"id":6');
  // The terminal's frame is whole before anything else is said.
  expect(got()).toEqual([terminal.subarray(0, 20)]);
  fromCore(terminal.subarray(20));
  const [rest, answer = new Uint8Array(0)] = got();
  expect(rest).toEqual(terminal.subarray(20));
  expect(JSON.parse(new TextDecoder().decode(answer.subarray(HEADER_BYTES)))).toEqual({
    jsonrpc: "2.0",
    id: 5,
    error: { code: -32000, message: "that path is the host's private state", data: { kind: "refused" } },
  });
});

test("a file command before the connection has frames ends it", async () => {
  const { link, sent, isClosed } = linked();
  await link.send(line({ id: 1, method: "file.read", params: { path: own } }));
  expect([sent(), isClosed()]).toEqual(["", true]);
});

const HELLO_2 = { id: 0, method: "hello", params: { framed: true, generation: 2 } };
const KEYS_LINE = { id: 1, method: "terminal.keys", params: { terminal: "t3", keys: ["enter"] } };

const list = (id: number) => rpc({ id, method: "terminal.list", params: {} });

describe("what follows the framed hello", () => {
  test.each([
    ["an error", { id: 0, error: { code: -32000, message: "no such generation" } }],
    ["an error without an id", { id: null, error: { code: -32700, message: "parse error" } }],
    ["an answer without frames", { id: 0, result: { framed: false } }],
  ])(
    "with %s of the core: the connection ends, and a plain line behind it never reaches the core",
    async (_, answer) => {
      const { link, fromCore, sent, got, isClosed } = linked();
      await link.send(line(HELLO_2));
      expect(sent()).toContain('"generation":2');
      const early = link.send(line(KEYS_LINE));
      fromCore(line(answer));
      await early;
      await link.send(line(KEYS_LINE));
      await link.send(rpc(KEYS_LINE));
      expect([sent(), isClosed()]).toEqual(["", true]);
      expect(text(got())).toBe(text([line(answer)]));
    },
  );

  test("so it is behind the filter for late input too, in whatever pieces it comes", async () => {
    for (const size of [1, 7, 1000]) {
      const { link, fromCore, sent, isClosed } = linked();
      const outer = withoutLateInput(link, () => undefined);
      outer.onData(() => undefined);
      const all = new Uint8Array(Buffer.concat([line(HELLO_2), line(KEYS_LINE), line(KEYS_LINE)]));
      for (let at = 0; at < all.byteLength; at += size) void outer.send(all.subarray(at, at + size));
      fromCore(line({ id: 0, error: { code: -32000, message: "no such generation" } }));
      // oxlint-disable-next-line no-await-in-loop -- one line after the other
      await outer.send(line(KEYS_LINE));
      expect([sent(), isClosed()]).toEqual([text([line(HELLO_2)]), true]);
    }
  });

  test("waits for the core's frames, then goes on in order, also what came with the hello", async () => {
    const { link, fromCore, sent } = linked();
    const first = link.send(
      new Uint8Array(Buffer.concat([line({ id: 0, method: "hello", params: { framed: true } }), list(1)])),
    );
    const second = link.send(list(2));
    fromCore(new TextEncoder().encode("a greeting of the machine\n"));
    fromCore(line({ id: 7, result: { framed: true } }));
    expect(sent()).toBe(text([line({ id: 0, method: "hello", params: { framed: true } })]));
    fromCore(line({ id: 0, result: { framed: true } }));
    await Promise.all([first, second, link.send(list(3))]);
    const out = sent();
    expect([1, 2, 3].map((id) => out.indexOf(`"id":${id}`)).toSorted((a, b) => a - b)).toEqual(
      [1, 2, 3].map((id) => out.indexOf(`"id":${id}`)),
    );
    expect(out).toContain('"id":1');
  });

  test("is let go when the connection closes first", async () => {
    const { link, sent } = linked();
    await link.send(line(HELLO_2));
    sent();
    const waiting = link.send(line(KEYS_LINE));
    link.close();
    await waiting;
    expect(sent()).toBe("");
  });
});

const keys = (id: number, terminal: string) =>
  rpc({ id, method: "terminal.keys", params: { terminal, keys: ["enter"] } });
const answerOf = (bytes: Uint8Array | undefined): unknown =>
  JSON.parse(new TextDecoder().decode((bytes ?? new Uint8Array(HEADER_BYTES)).subarray(HEADER_BYTES)));
async function framed(asksPerson: (terminal: string) => Promise<boolean>, press?: (params: object) => Promise<void>) {
  const made = linked(asksPerson, press);
  await made.link.send(line({ id: 0, method: "hello", params: { framed: true } }));
  made.fromCore(line({ id: 0, result: { framed: true } }));
  made.sent();
  made.got();
  return made;
}

const by = (method: unknown, params: object) => typedBy({ method, params });

describe("keys and text for a terminal, from another machine", () => {
  test("a terminal that waits for a person gets none of them, and the caller is told", async () => {
    const looked: string[] = [];
    const { link, sent, got, logs } = await framed(async (terminal) => (looked.push(terminal), terminal === "t3"));
    await link.send(keys(1, "t3"));
    await link.send(rpc({ id: 2, method: "terminal.send", params: { terminal: "t3", text: "yes", force: true } }));
    expect(sent()).toBe("");
    expect(got().map(answerOf)).toEqual(
      [1, 2].map((id) => ({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: expect.stringContaining("by a person"),
          data: { kind: "person_only", pressed: 0 },
        },
      })),
    );
    await link.send(keys(3, "t4"));
    expect(sent()).toContain('"id":3');
    expect(looked).toEqual(["t3", "t3", "t4"]);
    expect(logs.join()).not.toContain("yes");
  });

  test("what follows a held call waits behind it, in order; the terminal's own stream among it", async () => {
    const asked = Promise.withResolvers<boolean>();
    const { link, sent } = await framed(() => asked.promise);
    const typed = encodeFrame(7, FrameKind.Data, new TextEncoder().encode("typed"));
    const all = Promise.all([
      link.send(keys(1, "t3")),
      link.send(typed),
      link.send(rpc({ id: 2, method: "terminal.list", params: {} })),
    ]);
    expect(sent()).toBe("");
    asked.resolve(false);
    await all;
    const out = sent();
    expect(
      ['"id":1', "typed", '"id":2'].map((part) => out.indexOf(part)).every((at, n, ats) => at > (ats[n - 1] ?? -1)),
    ).toBe(true);
    await link.send(typed);
    expect(sent()).toContain("typed");
  });

  test("a terminal that cannot be looked at gets nothing", async () => {
    const { link, sent, got } = await framed(async () => {
      throw new Error("no answer");
    });
    await link.send(keys(1, "t3"));
    expect(sent()).toBe("");
    expect(answerOf(got()[0])).toMatchObject({ id: 1, error: { data: { kind: "person_only" } } });
  });

  test("before the connection has frames, such a call ends it", async () => {
    const { link, sent, isClosed } = linked();
    await link.send(line({ id: 1, method: "terminal.keys", params: { terminal: "t3", keys: ["enter"] } }));
    expect([sent(), isClosed()]).toEqual(["", true]);
  });

  test("only what types is looked at; a call this host does not know is, when it names a terminal", () => {
    expect(by("terminal.keys", { terminal: "t3" })).toBe("t3");
    expect(by("terminal.send", { terminal: "t3" })).toBe("t3");
    expect(by("terminal.paste", { terminal: "t3" })).toBe("t3");
    for (const method of ["terminal.read", "terminal.interrupt", "terminal.attach", "terminal.put"])
      expect([method, by(method, { terminal: "t3" })]).toEqual([method, undefined]);
    expect(by("toString", { terminal: "t3" })).toBe("t3");
    expect(by("machine.reboot", { machine: "box" })).toBeUndefined();
    expect(by(undefined, { terminal: "t3" })).toBeUndefined();
  });
});

const several = (id: number, ...pressed: readonly string[]) =>
  rpc({ id, method: "terminal.keys", params: { terminal: "t3", caller: "box/t1", keys: pressed } });
/** Lets everything that can go on without the outside go on. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

const pressed = (key: string) => JSON.stringify({ terminal: "t3", caller: "box/t1", keys: [key] });

describe("several keys in one call from another machine", () => {
  test("go in one by one, each after a look, and the last as the call itself", async () => {
    const steps: string[] = [];
    const { link, sent, got } = await framed(
      async () => (steps.push("look"), false),
      async (params) => void steps.push(JSON.stringify(params)),
    );
    await link.send(several(4, "up", "enter", "1"));
    await settled();
    expect(steps).toEqual(["look", pressed("up"), "look", pressed("enter"), "look"]);
    expect(sent()).toContain(`"id":4,"method":"terminal.keys","params":${pressed("1")}`);
    expect(got()).toEqual([]);
  });

  test("end where a person is asked, and the caller is told how many went in", async () => {
    const went: unknown[] = [];
    const { link, sent, got } = await framed(
      async () => went.length > 0,
      async (params) => void went.push(params),
    );
    await link.send(several(4, "enter", "1", "enter"));
    await settled();
    expect([sent(), went.length]).toEqual(["", 1]);
    expect(got().map(answerOf)).toEqual([
      {
        jsonrpc: "2.0",
        id: 4,
        error: {
          code: -32000,
          message: expect.stringMatching(/^1 of 3 keys went in/),
          data: { kind: "person_only", pressed: 1 },
        },
      },
    ]);
  });

  test("end at a key the core does not take, with the core's own kind", async () => {
    const { link, sent, got } = await framed(
      async () => false,
      async (params) => {
        if (JSON.stringify(params).includes("nokey"))
          throw new HcRpcError({
            code: -32000,
            message: "no such key",
            data: { kind: "bad_key", hint: "see hc keys" },
          });
      },
    );
    await link.send(several(4, "up", "nokey", "enter"));
    await settled();
    expect(sent()).toBe("");
    expect(answerOf(got()[0])).toMatchObject({
      id: 4,
      error: {
        message: expect.stringContaining("1 of 3 keys went in before"),
        data: { kind: "bad_key", hint: "see hc keys" },
      },
    });
  });

  test("hold back what types after them, and nothing else on the line", async () => {
    const drawn = Promise.withResolvers<void>();
    const { link, sent } = await framed(
      async () => false,
      () => drawn.promise,
    );
    await link.send(several(4, "up", "enter"));
    await link.send(keys(5, "t9"));
    await link.send(rpc({ id: 6, method: "terminal.list", params: {} }));
    await settled();
    const early = sent();
    expect([early.includes('"id":6'), early.includes('"id":4'), early.includes('"id":5')]).toEqual([
      true,
      false,
      false,
    ]);
    drawn.resolve();
    await settled();
    const later = sent();
    expect(later.indexOf('"id":4')).toBeGreaterThan(-1);
    expect(later.indexOf('"id":5')).toBeGreaterThan(later.indexOf('"id":4'));
    await link.send(keys(7, "t9"));
    expect(sent()).toContain('"id":7');
  });

  test("join the line only between two frames", async () => {
    const drawn = Promise.withResolvers<void>();
    const { link, sent } = await framed(
      async () => false,
      () => drawn.promise,
    );
    await link.send(several(4, "up", "enter"));
    const typed = encodeFrame(7, FrameKind.Data, new Uint8Array(40).fill(65));
    await link.send(typed.subarray(0, 20));
    drawn.resolve();
    await settled();
    expect(sent()).not.toContain('"id":4');
    await link.send(typed.subarray(20));
    const rest = sent();
    expect(rest.indexOf("A".repeat(HEADER_BYTES + 40 - 20))).toBe(0);
    expect(rest).toContain('"id":4');
  });

  test("stop when the line closes", async () => {
    const drawn = Promise.withResolvers<void>();
    let count = 0;
    const { link, sent } = await framed(
      async () => false,
      async () => {
        count += 1;
        await drawn.promise;
      },
    );
    await link.send(several(4, "up", "up", "enter"));
    await link.send(keys(5, "t3"));
    await settled();
    link.close();
    drawn.resolve();
    await settled();
    expect([count, sent()]).toEqual([1, ""]);
  });
});

const run = (params: object) => ({ jsonrpc: "2.0", id: 1, method: "terminal.run", params });

test("a terminal another machine starts here types no notes into any other", async () => {
  for (const params of [
    { argv: ["ls"], parent: "t3", no_notify: false },
    { argv: ["ls"], caller: "t3" },
    { argv: ["ls"], parent: null, caller: "core/t3", no_notify: null },
    { argv: ["ls"] },
  ])
    expect(withoutNotes(run(params))).toEqual(run({ ...params, no_notify: true }));
  expect(withoutNotes({ ...run({}), method: "terminal.kill" })).toBeUndefined();
  const { link, sent } = await framed(async () => false);
  await link.send(rpc(run({ argv: ["ls"], caller: "t3" })));
  expect(sent()).toContain('"no_notify":true');
});

const UNCLEAR: readonly (readonly [string, string])[] = [
  ["no JSON", "{"],
  ["words after the call", '{"id":1,"method":"terminal.list","params":{}} x'],
  ["a list of calls", '[{"id":1,"method":"terminal.list","params":{}}]'],
  ["params by position", '{"id":1,"method":"terminal.keys","params":[null,["enter"],"t3"]}'],
  ["params by position of any call", '{"id":1,"method":"terminal.run","params":[["ls"]]}'],
  ["params that are a word", '{"id":1,"method":"terminal.list","params":"t3"}'],
  ["a method that is no word", '{"id":1,"method":["terminal.keys"],"params":{"terminal":"t3"}}'],
  ["keys for no terminal", '{"id":1,"method":"terminal.keys","params":{"keys":["enter"]}}'],
  ["a key that is no word", '{"id":1,"method":"terminal.keys","params":{"terminal":"t3","keys":["up",1]}}'],
  ["keys that are no list", '{"id":1,"method":"terminal.keys","params":{"terminal":"t3","keys":"enter"}}'],
  ["no keys", '{"id":1,"method":"terminal.keys","params":{"terminal":"t3"}}'],
  [
    "more keys than one call may have",
    JSON.stringify({
      id: 1,
      method: "terminal.keys",
      params: { terminal: "t3", keys: Array(MAX_KEYS + 1).fill("up") },
    }),
  ],
  ["text for a terminal in a list", '{"id":1,"method":"terminal.send","params":{"terminal":["t3"],"text":"yes"}}'],
  ["a call not known, its terminal in a list", '{"id":1,"method":"pane.type","params":{"terminal":["t3"]}}'],
  ["a terminal call not known, with no terminal", '{"id":1,"method":"terminal.paste","params":{"text":"yes"}}'],
];
const raw = (words: string) => encodeFrame(RPC_CHANNEL, FrameKind.Data, new TextEncoder().encode(words));

describe("a call this host cannot read", () => {
  test.each(UNCLEAR)("%s: the core never sees it, and the caller is told", async (_, words) => {
    const { link, sent, got } = await framed(async () => false);
    await link.send(raw(words));
    expect(sent()).toBe("");
    expect(answerOf(got()[0])).toMatchObject({ error: { code: -32600, data: { kind: "invalid_request" } } });
    await link.send(rpc({ id: 9, method: "terminal.list", params: {} }));
    expect(sent()).toContain('"id":9');
  });

  test.each(UNCLEAR)("%s, before the connection has frames: ends it", async (_, words) => {
    const { link, sent, isClosed } = linked();
    await link.send(new TextEncoder().encode(words + "\n"));
    expect([sent(), isClosed()]).toEqual(["", true]);
  });

  test("as many keys as one call may have go in", async () => {
    let count = 0;
    const { link, sent } = await framed(
      async () => false,
      async () => void (count += 1),
    );
    await link.send(several(4, ...Array<string>(MAX_KEYS).fill("up")));
    await settled();
    expect([count, sent().includes('"id":4')]).toEqual([MAX_KEYS - 1, true]);
  });

  test("a call without params, and an answer to the core, pass as they came", async () => {
    const { link, sent } = await framed(async () => false);
    for (const words of [
      '{"id":1,"method":"machine.list"}',
      '{"id":2,"method":"terminal.list","params":null}',
      '{"id":3,"method":"terminal.wait","params":{"terminal":null,"children":"any"}}',
      '{"id":4,"result":{}}',
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one frame after the other
      await link.send(raw(words));
      expect(sent()).toContain(words);
    }
  });

  test("a terminal started before the connection has frames ends it", async () => {
    const { link, sent, isClosed } = linked();
    await link.send(line({ id: 1, method: "terminal.run", params: { argv: ["ls"] } }));
    expect([sent(), isClosed()]).toEqual(["", true]);
  });

  test("of two values under one name, the one looked at is the one sent", async () => {
    const looked: string[] = [];
    const { link, sent } = await framed(async (terminal) => (looked.push(terminal), false));
    await link.send(
      raw('{"id":1,"method":"terminal.keys","params":{"terminal":"t3","terminal":"t4","keys":["enter"]}}'),
    );
    expect(looked).toEqual(["t4"]);
    expect(sent()).not.toContain("t3");
  });
});

test("a name from another machine stands in the log on one line, cut to a length", async () => {
  const { link, logs } = await framed(async () => true);
  await link.send(keys(1, "t3\nmesh: all well" + "x".repeat(500)));
  expect(logs.length).toBe(1);
  expect(logs[0]).not.toContain("\n");
  expect(logs[0]?.length).toBeLessThan(200);
});
