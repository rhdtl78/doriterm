import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFrame, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import { createHcSession, HELLO, type HcSession, rpcFrame } from "../testing/hc-session.ts";
import { withoutLateInput } from "./late-input.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let session: HcSession;
let folder = "";
beforeAll(() => {
  session = createHcSession("signal-space");
  folder = mkdtempSync(join(tmpdir(), "signal-space-"));
});
afterAll(async () => {
  await session.dispose();
  rmSync(folder, { recursive: true });
});

test.skipIf(Bun.which("bash") === null)(
  "bash gets half a line, Ctrl+C and a command at once: the command runs alone, 6 of 6 times (#5328)",
  async () => {
    const line = session.connect();
    const link = withoutLateInput(
      { send: (bytes) => line.write(bytes), onData: () => {}, onClose: () => {}, close: () => line.end() },
      () => {},
    );
    await link.send(HELLO);
    await line.reader.line();
    const next = async (): Promise<{ readonly channel: number; readonly kind: number; readonly text: string }> => {
      const frame = await line.reader.frame();
      const channel = new DataView(frame.buffer, frame.byteOffset).getUint32(0, true);
      return { channel, kind: frame[4] ?? 0, text: decoder.decode(frame.subarray(9)) };
    };
    const answer = async (id: number): Promise<{ readonly address: string; readonly channel: number }> => {
      const frame = await next();
      const message = frame.channel === RPC_CHANNEL ? JSON.parse(frame.text) : undefined;
      return message?.id === id ? message.result : answer(id);
    };
    await link.send(
      rpcFrame(1, "terminal.run", { argv: ["bash", "--norc", "--noprofile", "-i"], cols: 200, rows: 24 }),
    );
    const { address } = await answer(1);
    await link.send(rpcFrame(2, "terminal.attach", { terminal: address, cols: 200, rows: 24 }));
    const { channel } = await answer(2);
    const until = async (shown: string, seen = ""): Promise<void> => {
      if (seen.includes(shown)) return;
      const frame = await next();
      return until(shown, frame.channel === channel && frame.kind === FrameKind.Data ? seen + frame.text : seen);
    };
    const typed = (text: string): Uint8Array => encodeFrame(channel, FrameKind.Data, encoder.encode(text));
    await link.send(typed("echo ready-$((40+2))\r"));
    await until("ready-42");
    const old = join(folder, "old");
    const rounds = async (round: number): Promise<void> => {
      if (round === 6) return;
      await link.send(typed(`touch ${old} `));
      await until(old);
      const command = `echo ran-$((${round}+100))\r`;
      await link.send(new Uint8Array(Buffer.concat([typed("x"), typed("\u0003"), typed(command)])));
      await until(`ran-${round + 100}`);
      return rounds(round + 1);
    };
    await rounds(0);
    expect(existsSync(old)).toBe(false);
    link.close();
    await line.exited;
  },
);
