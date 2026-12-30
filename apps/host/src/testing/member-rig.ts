import { encodeFrame, FrameKind, HEADER_BYTES, RPC_CHANNEL } from "@doriface/protocol";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Link } from "../link.ts";
import { memberLink, type MemberRules, type OwnState } from "../member-link.ts";

export const root = realpathSync(mkdtempSync(join(tmpdir(), "dh-own-")));
export const own = join(root, "work", "unusual");
mkdirSync(own, { recursive: true });
writeFileSync(join(own, "host-keys.json"), "{}");
symlinkSync(own, join(root, "link"), "junction");
export const state: OwnState = { dirs: [own], place: { platform: process.platform, home: root, cwd: tmpdir() } };

export const decoded = (parts: readonly Uint8Array[]): string =>
  parts.map((part) => new TextDecoder().decode(part)).join("");

/** A core that keeps what it is sent, and a link in front of it. */
export function linked(
  asksPerson: (terminal: string) => Promise<boolean> = async () => false,
  press: (params: object) => Promise<void> = async () => {},
  accepts: MemberRules["accepts"] = async () => {},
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
    { own: state, asksPerson, accepts, press, pause: async () => {} },
    (said) => void logs.push(said),
  );
  const got: Uint8Array[] = [];
  link.onData((bytes) => void got.push(bytes.slice()));
  return {
    link,
    logs,
    fromCore: (bytes: Uint8Array) => void toClient?.(bytes),
    sent: () => decoded(sent.splice(0)),
    got: () => got.splice(0),
    isClosed: () => closed,
  };
}
export const line = (value: object) => new TextEncoder().encode(`${JSON.stringify(value)}\n`);
export const rpc = (value: object) =>
  encodeFrame(RPC_CHANNEL, FrameKind.Data, new TextEncoder().encode(JSON.stringify(value)));

export const answerOf = (bytes: Uint8Array | undefined): unknown =>
  JSON.parse(new TextDecoder().decode((bytes ?? new Uint8Array(HEADER_BYTES)).subarray(HEADER_BYTES)));
export async function framed(
  asksPerson: (terminal: string) => Promise<boolean>,
  press?: (params: object) => Promise<void>,
  accepts?: MemberRules["accepts"],
) {
  const made = linked(asksPerson, press, accepts);
  await made.link.send(line({ id: 0, method: "hello", params: { framed: true } }));
  made.fromCore(line({ id: 0, result: { framed: true } }));
  made.sent();
  made.got();
  return made;
}
