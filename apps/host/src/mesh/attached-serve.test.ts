import { describe, expect, test } from "bun:test";
import { LinkClosedError } from "@doriface/client";
import { type ByteLink, SecureLinkError } from "@doriface/crypto";
import { encodeFrame, encodeInputMark, FrameKind, type MachineView } from "@doriface/protocol";
import { HELLO } from "../testing/hc-session.ts";
import { shareable } from "./attached-doc.ts";
import { reachOf, remoteLine, serveAttached } from "./attached-serve.ts";
import type { MeshView } from "./mesh-view.ts";
import { settle } from "./testing/fake-clock.ts";
import { hostIdFor } from "./testing/hc-mesh.ts";
import { attachedVia, meshVia } from "./via.ts";

const PROGRAM = "/opt/doriface-host";
const STATE = "/state";
const forms = { program: PROGRAM, stateDir: STATE };
const view: MeshView = { members: [], revoked: [] };
const machine = (fields: Partial<MachineView> & Pick<MachineView, "name" | "target">): MachineView => ({
  host: fields.name,
  id: `core-${fields.name}`,
  state: "connected",
  version: "0",
  ...fields,
});
const list: readonly MachineView[] = [
  machine({ name: "box1", target: "me@10.0.0.7:2222" }),
  machine({ name: "a", target: meshVia(PROGRAM, STATE, hostIdFor("a")), via: true }),
  machine({ name: "far", target: attachedVia(PROGRAM, STATE, { hostId: hostIdFor("b"), name: "far" }), via: true }),
];

/** One end of a link: what was sent on it, its closes, and a way to deliver bytes to whoever listens. */
function endpoint(): ByteLink & {
  readonly sent: string[];
  readonly closes: (number | undefined)[];
  deliver(text: string | Uint8Array): void;
  end(): void;
} {
  const data = new Set<(bytes: Uint8Array) => void>();
  const close = new Set<(error: Error | undefined) => void>();
  const sent: string[] = [];
  const closes: (number | undefined)[] = [];
  return {
    sent,
    closes,
    send: (bytes) => void sent.push(new TextDecoder().decode(bytes)),
    onData: (listener) => (data.add(listener), () => data.delete(listener)),
    onClose: (listener) => (close.add(listener), () => close.delete(listener)),
    close: (code) => void closes.push(code),
    deliver: (text) =>
      data.forEach((listener) => listener(typeof text === "string" ? new TextEncoder().encode(text) : text)),
    end: () => close.forEach((listener) => listener(undefined)),
  };
}

function served(asks: readonly string[] = []) {
  const looked: string[] = [];
  const secure = endpoint();
  const reach = endpoint();
  const spawned: (readonly string[])[] = [];
  serveAttached(secure, "member-key", {
    list: () => Promise.resolve(list),
    shareable: (entry) => shareable(entry, view, forms),
    spawn: (argv) => (spawned.push(argv), reach),
    look: {
      asksPerson: async (terminal) => (looked.push(terminal), asks.includes(terminal)),
      accepts: async (terminal, mark, typed) => void looked.push(JSON.stringify([terminal, mark, typed])),
      press: async (params) => void looked.push(JSON.stringify(params)),
    },
    refusal: (coreId) => (coreId === undefined || coreId === "core-b" ? undefined : "core id does not match"),
    log: () => undefined,
  });
  return { secure, reach, spawned, looked };
}

const keys = (id: number, terminal: string, ...pressed: readonly string[]) => {
  const call = { jsonrpc: "2.0", id, method: "terminal.keys", params: { terminal, keys: pressed } };
  return encodeFrame(0, FrameKind.Data, new TextEncoder().encode(JSON.stringify(call)));
};

describe("a member's line to a machine attached here (#2997)", () => {
  test.each([
    [
      "names a generation the core does not have",
      '{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true,"generation":2}}\n',
      4400,
    ],
    ["is not the first line", '{"jsonrpc":"2.0","id":1,"method":"machine.list"}\n', 4400],
    [
      "names another core than the member's",
      '{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true,"core":{"id":"x","name":"x"}}}\n',
      4401,
    ],
  ])("a hello that %s ends it: the machine gets nothing", async (_, line, code) => {
    const press = { jsonrpc: "2.0", id: 2, method: "terminal.keys", params: { terminal: "t3", keys: ["enter"] } };
    for (const pieces of [
      [
        `{"v":1,"name":"box1"}
${line}${JSON.stringify(press)}
`,
      ],
      ['{"v":1,"name":"box1"}\n', line, JSON.stringify(press) + "\n"],
    ]) {
      const { secure, reach } = served();
      for (const piece of pieces) {
        secure.deliver(piece);
        // oxlint-disable-next-line no-await-in-loop -- one piece after the other
        await settle();
      }
      expect(reach.sent).toEqual([]);
      expect(secure.closes).toEqual([code]);
    }
  });

  test("holds keys for a terminal there to a look through this core", async () => {
    const { secure, reach, looked } = served(["box1/t3"]);
    secure.deliver('{"v":1,"name":"box1"}\n{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n');
    await settle();
    reach.deliver('{"jsonrpc":"2.0","id":0,"result":{"framed":true}}\n');
    reach.sent.length = 0;
    secure.deliver(keys(1, "t3", "enter"));
    await settle();
    expect(reach.sent).toEqual([]);
    expect(secure.sent.at(-1)).toContain('"kind":"person_only"');
    secure.deliver(keys(2, "t4", "enter"));
    await settle();
    expect(reach.sent.join("")).toContain('"id":2');
    expect(looked).toEqual(["box1/t3", "box1/t4"]);
    secure.deliver(keys(3, "t4", "up", "enter"));
    await settle();
    expect(looked.slice(2)).toEqual(["box1/t4", JSON.stringify({ terminal: "box1/t4", keys: ["up"] })]);
  });

  test("holds an accept there to this core's own judgement, under the name it has here", async () => {
    const { secure, reach, looked } = served(["box1/t3"]);
    secure.deliver('{"v":1,"name":"box1"}\n{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n');
    await settle();
    reach.deliver('{"jsonrpc":"2.0","id":0,"result":{"framed":true}}\n');
    reach.sent.length = 0;
    const accept = { labels: ["Yes"], prompt: "1.1.0", asked: "2" };
    const call = { jsonrpc: "2.0", id: 1, method: "terminal.keys", params: { terminal: "t3", keys: ["1"], accept } };
    secure.deliver(encodeFrame(0, FrameKind.Data, new TextEncoder().encode(JSON.stringify(call))));
    await settle();
    expect(looked).toEqual([JSON.stringify(["box1/t3", accept, { keys: ["1"] }])]);
    expect(reach.sent.join("")).toContain('"params":{"terminal":"t3","keys":["1"]}');
  });

  test("runs herdr's own ssh reach to the machine and pipes its bytes both ways", async () => {
    const { secure, reach, spawned } = served();
    secure.deliver('{"v":1,"name":"box1"}\n{"jsonrpc":"2.0","id":0,"method":"hello"}\n');
    await settle();
    expect(spawned).toEqual([
      [
        "ssh",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=10",
        "-o",
        "ServerAliveInterval=15",
        "-o",
        "ServerAliveCountMax=4",
        "-p",
        "2222",
        "--",
        "me@10.0.0.7",
        remoteLine(null),
      ],
    ]);
    expect(reach.sent.join("")).toBe('{"jsonrpc":"2.0","id":0,"method":"hello"}\n');
    reach.deliver("hello back");
    expect(secure.sent).toEqual(["hello back"]);
    reach.end();
    expect(secure.closes).toEqual([1000]);
  });

  test("a closed member's line stops forwarding buffered child output; another line still carries replies", async () => {
    const closing = served();
    const other = served();
    for (const line of [closing, other]) line.secure.deliver('{"v":1,"name":"box1"}\n');
    await settle();

    closing.reach.deliver("before close");
    closing.secure.end();
    closing.reach.deliver("buffered stdout");
    other.reach.deliver("still connected");

    expect(closing.reach.closes).toHaveLength(1);
    expect(closing.secure.sent).toEqual(["before close"]);
    expect(other.secure.sent).toEqual(["still connected"]);
  });

  test("late input for the machine is refused here, the last host before it (#5286)", async () => {
    const { secure, reach } = served();
    const page: string[] = [];
    secure.send = (bytes) => void page.push(new TextDecoder("latin1").decode(bytes));
    secure.deliver(`{"v":1,"name":"box1"}\n${new TextDecoder().decode(HELLO)}`);
    await settle();
    const core = "00d1f2a3b4c5d6e7f8091a2b3c4d5e6f";
    reach.deliver(`${JSON.stringify({ jsonrpc: "2.0", id: 0, result: { framed: true, core: { id: core } } })}\n`);
    const late = { core, n: 5, at: -60_000, paste: false, breaks: false, behindPaste: false, behindUpload: false };
    const enter = encodeFrame(4, FrameKind.Data, new Uint8Array([13]));
    secure.deliver(new Uint8Array(Buffer.concat([encodeInputMark(4, late), enter])));
    await settle();
    expect(reach.sent.slice(1)).toEqual([new TextDecoder().decode(encodeFrame(4, FrameKind.Close))]);
    expect(page.at(-1)).toContain('{"reason":"late_input","from":5}');
  });

  test.each(["a", "far", "nope"])("refuses %s: not a plain machine attached to this core", async (name) => {
    const { secure, spawned } = served();
    secure.deliver(`${JSON.stringify({ v: 1, name })}\n`);
    await settle();
    expect(spawned).toEqual([]);
    expect(secure.closes).toEqual([4404]);
  });

  test.each(["member", "child"] as const)(
    "a %s write reporting closure ends the line even before close notification",
    async (side) => {
      const { secure, reach } = served();
      const dest = side === "member" ? secure : reach;
      dest.send = () => {
        throw side === "member" ? new SecureLinkError(undefined, "closed") : new LinkClosedError("closed");
      };
      secure.deliver('{"v":1,"name":"box1"}\n{"jsonrpc":"2.0","id":0,"method":"hello"}\n');
      secure.deliver('{"jsonrpc":"2.0","id":1,"method":"machine.list"}\n');
      await settle();
      reach.deliver("reply");
      reach.end();

      expect(secure.closes).toEqual([1011]);
      expect(reach.closes).toHaveLength(1);
    },
  );

  test("a strange error of the machine's line ends that line only, and is no rejection the host would die of", async () => {
    const { secure, reach } = served();
    const unhandled: unknown[] = [];
    const note = (error: unknown): void => void unhandled.push(error);
    process.on("unhandledRejection", note);
    try {
      reach.send = () => {
        throw new Error("spawned line gone wrong");
      };
      secure.deliver('{"v":1,"name":"box1"}\n{"jsonrpc":"2.0","id":0,"method":"hello"}\n');
      secure.deliver('{"jsonrpc":"2.0","id":1,"method":"machine.list"}\n');
      await settle();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect({ unhandled, member: secure.closes, machine: reach.closes.length }).toEqual({
        unhandled: [],
        member: [1011],
        machine: 1,
      });
    } finally {
      process.off("unhandledRejection", note);
    }
  });

  test("refuses a line that does not start with its name line", async () => {
    const { secure, spawned } = served();
    secure.deliver('{"v":1}\n');
    await settle();
    expect(spawned).toEqual([]);
    expect(secure.closes).toEqual([4404]);
  });

  test("a via machine runs its command with herdr's remote line, in the session it was added with", () => {
    const fly = machine({ name: "fly", target: "fly ssh console -C", via: true, session: "work" });
    expect(reachOf(fly)).toEqual(["sh", "-c", 'fly ssh console -C "$1"', "sh", remoteLine("work")]);
    expect(remoteLine("work")).toContain("connect --session");
  });
});
