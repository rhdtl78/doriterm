// A write into a recording, line by line: a line can make its program ask a person, and the next one would answer.
import { rawOf, text, type Raw } from "../src/json.ts";
import { DRAW_MS } from "../src/type-guard.ts";
import { type Clock, pause } from "./clock.ts";
import { TerminalInvokeError } from "./pty/frame.ts";
import { expectActivityAdmissible, INVALID_LIFECYCLE_OPTIONS } from "./pty/lifecycle.ts";
import type { PtyWriteRequest } from "./pty/protocol.ts";
import { type Dial, settleReply } from "./terminal-ops-reply.ts";

/**
 * Called before a recording is typed into, which is a terminal of the core as well: throws while a person is asked
 * there, and answers whether its program still runs. `went` says what of the same write went in before.
 */
export type MayType = (session: string, went?: string) => Promise<boolean>;

const LINE = /[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+/g;
const NO_ACTIVITY = "stdin_activity_timeout";
/** The shortest wait a recorder takes. */
const SHORTEST_MS = 250;

const frameIn = (reply: Raw): Raw => rawOf(reply["result"] ?? rawOf(reply["error"])["result"]);
const isObserved = (reply: Raw): boolean =>
  rawOf(frameIn(reply)["stdinEffect"])["observed"] === true;

/** Whether the line went in: a program that printed nothing in time took it all the same. */
const wentIn = (reply: Raw): boolean =>
  reply["ok"] === true || text(rawOf(reply["error"]), "code") === NO_ACTIVITY;

/** The last line's reply as the whole write's: the recorder counted and watched that line alone. */
const asOneWrite = (reply: Raw, data: string, observed: boolean): Raw => {
  const stdinEffect = { acceptedBytes: Buffer.byteLength(data), observed };
  const result = { ...frameIn(reply), stdinEffect };
  if (reply["ok"] === true || observed) return { ok: true, kind: "write", result };
  return { ...reply, error: { ...rawOf(reply["error"]), result } };
};

/** The recorder's answer to the write; undefined when no recorder took its first line. */
export const typeLines = async (
  deps: { readonly dial: Dial; readonly mayType: MayType; readonly clock: Clock },
  session: string,
  request: PtyWriteRequest,
): Promise<Raw | undefined> => {
  const { data, expectActivityMs } = request;
  const lines = data.match(LINE) ?? [];
  const watched = expectActivityMs !== undefined;
  if (lines.length > 1 && watched && !expectActivityAdmissible(expectActivityMs, data))
    throw new TerminalInvokeError("malformed_input", INVALID_LIFECYCLE_OPTIONS);
  let observed = false;
  for (const [done, line] of lines.entries()) {
    const went =
      done === 0 ? undefined : `${done} of ${lines.length} lines went in, the rest was not typed`;
    // oxlint-disable-next-line no-await-in-loop -- each line goes in after the one before it was drawn
    if (done > 0) await pause(deps.clock, DRAW_MS).done;
    const last = done === lines.length - 1;
    const wait = watched ? { expectActivityMs: SHORTEST_MS } : { yieldMs: SHORTEST_MS };
    const each: PtyWriteRequest = last
      ? { ...request, data: line }
      : { kind: "write", data: line, ...wait };
    // oxlint-disable-next-line no-await-in-loop -- as above
    const runs = await deps.mayType(session, went);
    // oxlint-disable-next-line no-await-in-loop -- as above
    const reply = runs ? await deps.dial(session, each) : undefined;
    if (reply === undefined) {
      if (went === undefined) return undefined;
      throw new TerminalInvokeError("stdin_closed", `the program of ${session} ended; ${went}`);
    }
    observed ||= isObserved(reply);
    if (last)
      return watched && lines.length > 1 && wentIn(reply)
        ? asOneWrite(reply, data, observed)
        : reply;
    if (!wentIn(reply)) settleReply(session, reply);
  }
  return undefined;
};
