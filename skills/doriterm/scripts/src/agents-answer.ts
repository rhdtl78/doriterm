// Answering one agent that waits on a person (#93): exactly the request it names, after a fresh
// read shows it is still open, then read back closed. A session gets the engine's own later-answer
// message through omo's thread SDK; a terminal gets the words typed. An agent a person opened takes
// an answer only under their words (`asked`). A terminal that waits for a permission or a sign-in, or
// names no reason, takes none here: a person answers it in the app, whatever `asked` says.
import type { WaitingList, WaitingOptions, WaitingRow } from "./agents-waiting.ts";
import { agentTree, answeredByCall, answeredInTerminal } from "./agents.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, hasCode } from "./errors.ts";
import { count, rawOf } from "./json.ts";
import { answerMessage, type Answer } from "./question-records.ts";
import { hcAddress, type Rpc } from "./rpc.ts";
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
  waiting: (options?: WaitingOptions) => Promise<WaitingList>,
  deps: WaitingDeps = {},
) => {
  const sleep = deps.sleep ?? Bun.sleep;

  const resolve = async (target: string | WaitingRow): Promise<WaitingRow> => {
    // A row may be stale: it is read again from the current list, over every record its machine
    // keeps, and who opened it comes from that read, never from the caller's copy. One no longer
    // listed waits on nobody, so it is refused before anything is sent.
    if (typeof target !== "string") {
      const { rows } = await waiting({ on: target.machine, days: ALL_RECORDS_DAYS });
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
    const { rows } = await waiting();
    const found = rows.filter(
      (row) =>
        (row.terminal !== undefined && hcAddress(row.terminal) === hcAddress(target)) ||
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

  /** Since when the terminal asks the row's question; undefined once it asks another or none. */
  const asking = async (row: WaitingRow, terminal: string) => {
    try {
      const reply = await rpc("terminal.get", { terminal: hcAddress(terminal) });
      const [now] = agentTree({ terminals: [reply] });
      const same =
        now?.status === "blocked" && (now.why ?? "blocked") === row.why && now.message === row.text;
      return same
        ? { since: count(rawOf(reply), "status_ms"), read: answeredInTerminal(rawOf(reply)) }
        : undefined;
    } catch (error) {
      if (hasCode(error, "not_found")) return undefined;
      throw error;
    }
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
    if (row.terminal !== undefined && !answeredByCall(row.why))
      throw new DoritermError(
        "person_only",
        `${where} waits for a person (${row.why === "blocked" ? "no reason named" : row.why}); nothing was sent`,
        "a person answers it in the app or its terminal; do not try it with exec, run, a script or hc",
      );
    if (row.opener === "person" && asked === undefined) {
      throw new DoritermError(
        "protected",
        `${where} (${row.name ?? "unnamed"}) was opened by a person; refusing to answer for them`,
        "answer its question only when the person asked: pass their words in { asked }",
      );
    }
    if (row.terminal !== undefined) {
      const terminal = row.terminal;
      const question = await asking(row, terminal);
      if (question === undefined)
        throw refusal(
          "not_open",
          `${row.terminal} no longer waits; nothing was sent`,
          "list again with dt.agents.waiting()",
        );
      if (!question.read)
        throw new DoritermError(
          "person_only",
          `${row.terminal} asks a question of an agent whose screen cannot be read; nothing was sent`,
          "a person answers it in the app or its terminal; do not try it with exec, run, a script or hc",
        );
      const words =
        typeof given === "string" ? given : Array.isArray(given) ? given.join(", ") : undefined;
      if (words === undefined)
        throw new DoritermError(
          "usage",
          "a terminal takes one answer, not one per header",
          "pass a label or text",
        );
      const message = options.comment === undefined ? words : `${words}\n${options.comment}`;
      await rpc("terminal.send", {
        terminal: hcAddress(row.terminal),
        text: message,
        force: true,
        ...(caller === undefined ? {} : { caller }),
      });
      const closed = await readBack(terminal, async () => {
        const now = await asking(row, terminal);
        return now !== undefined && now.since === question.since;
      });
      return {
        delivered: true,
        closed,
        machine: row.machine,
        target: row.terminal,
        requestId: undefined,
        message,
      };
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
