import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { encodeFrame, encodeInputMark, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import { FakeCore } from "../testing/fake-core.ts";
import { HELLO } from "../testing/hc-session.ts";
import { withoutLateInput } from "./late-input.ts";

// A signal key is kept apart from the keys around it, however the line delivers them (#5328).
beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

const CORE = "00d1f2a3b4c5d6e7f8091a2b3c4d5e6f";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const data = (channel: number, text: string, kind: number = FrameKind.Data): Uint8Array =>
  encodeFrame(channel, kind, encoder.encode(text));
const pasted = (channel: number, text: string): Uint8Array[] => [
  encodeInputMark(channel, {
    core: CORE,
    n: 0,
    at: 5,
    paste: true,
    breaks: false,
    behindPaste: false,
    behindUpload: false,
  }),
  data(channel, text),
];

/** A page's link to a core, past the hello. */
async function rig() {
  const core = new FakeCore();
  const link = withoutLateInput(
    core,
    () => {},
    () => 5,
  );
  link.onData(() => {});
  link.onClose(() => {});
  await link.send(HELLO);
  await core.reply(encoder.encode(`{"jsonrpc":"2.0","id":0,"result":{"framed":true,"core":{"id":"${CORE}"}}}\n`));
  const began = performance.now();
  const seen: (readonly [ms: number, channel: number, text: string])[] = [];
  /** What the core has got since the last look, and when it was looked. */
  const look = (): void => {
    for (const { channel, payload } of core.frames().slice(seen.length))
      seen.push([performance.now() - began, channel, decoder.decode(payload)]);
  };
  return {
    core,
    link,
    /** All of it in one piece, as a line delivers it that had stood still. */
    gives: (...frames: readonly Uint8Array[]): void => {
      void link.send(new Uint8Array(Buffer.concat(frames)));
      look();
    },
    after: (ms: number): void => {
      for (let step = 0; step < ms; step += 1) {
        jest.advanceTimersByTime(1);
        look();
      }
    },
    seen,
  };
}

test("half a line, Ctrl+C and a command in one piece: the Ctrl+C comes 50 ms behind the line, the command 100 ms behind that", async () => {
  for (const frames of [[data(3, "rm -r "), data(3, "\u0003"), data(3, "ls\r")], [data(3, "rm -r \u0003ls\r")]]) {
    // oxlint-disable-next-line no-await-in-loop -- one line after the other, on one clock
    const page = await rig();
    page.gives(...frames);
    page.after(300);
    expect(page.seen).toEqual([
      [0, 3, "rm -r "],
      [50, 3, "\u0003"],
      [150, 3, "ls\r"],
    ]);
  }
});

test("the clock's answer tells a page that this host does so", async () => {
  const page = await rig();
  const answers: string[] = [];
  page.link.onData((bytes) => void answers.push(decoder.decode(bytes)));
  page.gives(
    data(RPC_CHANNEL, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "doc.get", params: { name: "doriface-clock" } })),
  );
  expect(answers.join("")).toContain('"apart":true');
});

test("typed at a person's pace nothing waits", async () => {
  const page = await rig();
  page.gives(data(3, "a"));
  page.after(50);
  page.gives(data(3, "\u0003"));
  page.after(100);
  page.gives(data(3, "b"));
  expect(page.seen.map(([ms]) => ms)).toEqual([0, 50, 150]);
});

test("while a key waits, all behind it on the connection waits: no answer of the core overtakes it", async () => {
  const page = await rig();
  page.gives(data(3, "a\u0003"), data(RPC_CHANNEL, "question"), data(4, "other"));
  page.after(49);
  expect(page.seen).toEqual([[0, 3, "a"]]);
  page.after(1);
  expect(page.seen.slice(1)).toEqual([
    [50, 3, "\u0003"],
    [50, RPC_CHANNEL, "question"],
    [50, 4, "other"],
  ]);
});

test("another terminal's keys are not in front of a Ctrl+C, and Ctrl+C twice does not wait for itself", async () => {
  const page = await rig();
  page.gives(data(4, "a"), data(3, "\u0003"), data(3, "\u0003"), data(4, "b"));
  expect(page.seen.map(([ms, , text]) => [ms, text])).toEqual([
    [0, "a"],
    [0, "\u0003"],
    [0, "\u0003"],
    [0, "b"],
  ]);
});

test("Ctrl+Z, Ctrl+\\\\ and a terminal's own answer in front of them are kept apart as well", async () => {
  const page = await rig();
  page.gives(data(3, "\u001b[1;1R", FrameKind.AutomaticInput), data(3, "\u001a"), data(3, "fg\r"), data(3, "\u001c"));
  page.after(400);
  expect(page.seen.map(([ms]) => ms)).toEqual([0, 50, 150, 200]);
});

test("a control byte inside a paste or a long input is no key: it goes as it came, and still waits behind a Ctrl+C", async () => {
  const long = `${"x".repeat(300)}\u0003y`;
  const page = await rig();
  page.gives(...pasted(3, "a\u0003b"), data(3, "\u001b[200~a\u0003b\u001b[201~"), data(3, long));
  expect(page.seen.map(([ms, , text]) => [ms, text])).toEqual([
    [0, "a\u0003b"],
    [0, "\u001b[200~a\u0003b\u001b[201~"],
    [0, long],
  ]);
  page.after(50);
  page.gives(data(3, "\u0003"), ...pasted(3, "c"));
  page.after(200);
  expect(page.seen.slice(3).map(([ms, , text]) => [ms, text])).toEqual([
    [50, "\u0003"],
    [150, "c"],
  ]);
});

test("the core ends while a key waits: nothing is written any more", async () => {
  const page = await rig();
  page.gives(data(3, "a\u0003b"));
  page.core.end();
  page.after(300);
  expect(page.seen).toEqual([[0, 3, "a"]]);
});

test("a client that sends Ctrl+C and a command and leaves at once: the command still arrives, and then the core is left", async () => {
  const page = await rig();
  page.gives(data(3, "a\u0003b"));
  page.link.close();
  page.after(149);
  expect(page.core.closed).toBe(false);
  page.after(1);
  expect([page.seen.map(([, , text]) => text).join(""), page.core.closed]).toEqual(["a\u0003b", true]);

  const idle = await rig();
  idle.gives(data(3, "a"));
  idle.link.close();
  expect(idle.core.closed).toBe(true);
});
