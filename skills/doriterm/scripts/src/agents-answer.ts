// Answering one agent that waits on a person (#93): exactly the request it names, after a fresh
// read shows it is still open, then read back closed. A session gets the engine's own later-answer
// message through omo's thread SDK, and one a person opened takes an answer only under their words
// (`asked`). In a terminal the answer is the exact label of an option of the prompt on its screen
// (src/accept-prompt.ts): only where an agent opened it, whatever `asked` says.
import type { WaitingList, WaitingOptions, WaitingRow } from "./agents-waiting.ts";
import { acceptOption } from "./accept-prompt.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { answerMessage, type Answer } from "./question-records.ts";
import type { Rpc } from "./rpc.ts";
import { readSessions } from "./session-records.ts";
import { wordsOf } from "./targets.ts";
import { ANSWER_ENGINE_SINCE, takesAnswers } from "./omo-engine.ts";
import { listedThreads, sendToThread } from "./omo-thread-sdk.ts";

export type AnswerOptions = { readonly asked?: string; readonly comment?: string };
/** Returned only once the read-back shows the request closed; otherwise answer throws not_closed. */
export type AnswerOutcome = {
  readonly delivered: true;
  readonly closed: true;
  readonly machine: string;
  readonly target: string;
  readonly requestId: string | undefined;
  readonly message: string;
};
export type WaitingDeps = {
  readonly sleep?: (ms: number) => Promise<void>;
  readonly readBacks?: number;
  readonly readBackMs?: number;
};

/** What waits now: everywhere or on some machines, and in one terminal. */
type Reads = {
  readonly waiting: (options?: WaitingOptions) => Promise<WaitingList>;
  readonly waitingIn: (terminal: string) => Promise<WaitingRow | undefined>;
};

/** A terminal's address, `t7` or `box/t7`; no request or thread id looks like one. */
const ADDRESS = /^(?:[^/]+\/)?t\d[0-9a-z]*$/;
/** Wide enough to reach every session record a machine keeps. */
const ALL_RECORDS_DAYS = 36_500;

const refusal = (
  code: "not_open" | "unknown_target",
  message: string,
  hint: string,
): DoritermError => new DoritermError(code, message, hint);

export const answerApi = (
  rpc: Rpc,
  caller: string | undefined,
  { waiting, waitingIn }: Reads,
  deps: WaitingDeps = {},
) => {
  const sleep = deps.sleep ?? Bun.sleep;

  const resolve = async (target: string | WaitingRow): Promise<WaitingRow> => {
    // A row may be stale: a terminal is read again, a session over every record its machine keeps,
    // and who opened it comes from that read, never from the caller's copy. One that no longer
    // waits is refused before anything is sent.
    if (typeof target !== "string") {
      const rows =
        target.terminal === undefined
          ? (await waiting({ on: target.machine, days: ALL_RECORDS_DAYS })).rows
          : [await waitingIn(target.terminal)].filter((row) => row !== undefined);
      const same = (row: WaitingRow) =>
        target.requestId !== undefined
          ? row.requestId === target.requestId
          : row.terminal !== undefined &&
            row.terminal === target.terminal &&
            row.why === target.why &&
            row.text === target.text;
      const current = rows.find(same);
      if (current === undefined)
        throw refusal(
          "not_open",
          `${target.terminal ?? target.thread ?? target.requestId ?? "the request"} no longer waits; nothing was sent`,
          "list again with dt.agents.waiting()",
        );
      return current;
    }
    const found = ADDRESS.test(target)
      ? [await waitingIn(target)].filter((row) => row !== undefined)
      : (await waiting()).rows.filter(
          (row) =>
            row.requestId === target ||
            (row.thread !== undefined && target.length >= 8 && row.thread.startsWith(target)),
        );
    const [row, ...more] = found;
    if (row === undefined)
      throw refusal(
        "unknown_target",
        `nothing waiting on a person answers to ${target}`,
        "dt.agents.waiting() lists every agent that waits",
      );
    if (more.length > 0)
      throw new DoritermError(
        "ambiguous",
        `${found.length} waiting requests answer to ${target}`,
        "pass the row from dt.agents.waiting()",
      );
    return row;
  };

  const sessionOf = async (row: WaitingRow) => {
    const [read] = await readSessions(rpc, caller, row.machine, { record: row.record });
    const open = read?.open.find((each) => each.requestId === row.requestId);
    return { open, blocked: read?.blocked ?? true };
  };

  const answerTerminal = async (
    row: WaitingRow,
    terminal: string,
    given: Answer,
    comment: string | undefined,
  ): Promise<AnswerOutcome> => {
    if (typeof given !== "string" && !Array.isArray(given))
      throw new DoritermError(
        "usage",
        "a terminal takes one answer, not one per header",
        "pass an option's label",
      );
    if (comment !== undefined)
      throw new DoritermError(
        "usage",
        "an option of a terminal's prompt takes no comment; nothing was sent",
        "answer with the label alone, then term.send(comment) once it is at work",
      );
    const labels = typeof given === "string" ? [given] : given;
    await acceptOption(rpc, terminal, { labels }, { pause: deps.sleep });
    return {
      delivered: true,
      closed: true,
      machine: row.machine,
      target: terminal,
      requestId: undefined,
      message: labels.join(", "),
    };
  };

  const readBack = async (where: string, open: () => Promise<boolean>): Promise<true> => {
    for (let at = 0; at < (deps.readBacks ?? 20); at += 1) {
      if (!(await open())) return true;
      await sleep(deps.readBackMs ?? 1500);
    }
    throw new DoritermError(
      "not_closed",
      `the answer reached ${where}, but its request still reads open`,
      "read the session or terminal before anything else: never send a second answer blind",
    );
  };

  const answer = async (
    target: string | WaitingRow,
    given: Answer,
    options: AnswerOptions = {},
  ): Promise<AnswerOutcome> => {
    checkOptions(fail, "agents.answer", options, ["asked", "comment"]);
    const row = await resolve(target);
    const where = row.terminal ?? row.thread ?? "";
    const asked = wordsOf(options.asked);
    if (row.terminal !== undefined)
      return answerTerminal(row, row.terminal, given, options.comment);
    if (row.opener === "person" && asked === undefined) {
      throw new DoritermError(
        "protected",
        `${where} (${row.name ?? "unnamed"}) was opened by a person; refusing to answer for them`,
        "answer its question only when the person asked: pass their words in { asked }",
      );
    }
    const engine = (await listedThreads(rpc, caller, row.machine)).get(row.thread ?? "");
    if (!takesAnswers(engine))
      throw new DoritermError(
        "person_only",
        `${where} is held by ${engine === undefined ? "no engine that names its version" : `engine ${engine}`}; nothing was sent`,
        `a person answers it in the app; this call does from omo's engine ${ANSWER_ENGINE_SINCE} on`,
      );
    // Read last, so that as little as possible can happen between this and the send.
    const { open, blocked } = await sessionOf(row);
    if (open === undefined || row.thread === undefined) {
      throw refusal(
        "not_open",
        `request ${row.requestId ?? "?"} of ${where} is no longer open; nothing was sent`,
        "list again with dt.agents.waiting()",
      );
    }
    if (blocked) {
      throw refusal(
        "not_open",
        `${where} now waits on a later question, which would take this answer; nothing was sent`,
        "the later question is answered first, then answer this one",
      );
    }
    const message = answerMessage(open.requestId, open.questions, given, options.comment);
    const key = `dt-answer-${open.requestId}`;
    const delivered = await sendToThread(rpc, caller, row.machine, {
      thread: row.thread,
      message,
      key,
    });
    if (delivered.kind === "held") {
      throw new DoritermError(
        "held",
        `the answer reached ${row.thread} (delivery ${delivered.id ?? "?"}) but the session holds it behind the person's hold; the request stays open until they release it`,
        "leave it: the person releases the session, then it reads the answer; never resend",
      );
    }
    const closed = await readBack(
      row.thread,
      async () => (await sessionOf(row)).open !== undefined,
    );
    return {
      delivered: true,
      closed,
      machine: row.machine,
      target: row.thread,
      requestId: open.requestId,
      message,
    };
  };

  return answer;
};
