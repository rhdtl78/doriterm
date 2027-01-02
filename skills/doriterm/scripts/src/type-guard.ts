// Nothing is typed into a terminal while a person is asked there: a permission question, a plan, a
// sign-in, or anything that cannot be told from one. The app's own readers judge the screen
// (src/vendor/person-asked), whatever the program says of itself. Only the keys that accept one
// option, by its label, of a prompt in a terminal an agent opened go in (src/accept-prompt.ts).
import { coreError, DoritermError, type Kind } from "./errors.ts";
import { compact, list, parseJson, rawOf, text, type Raw } from "./json.ts";
import type { Rpc } from "./rpc.ts";
import { badReply, NOTHING, shownTerminal } from "./shown-terminal.ts";
import {
  acceptMarkOf,
  AcceptRefused,
  checkAccept,
  terminalAsksPerson,
} from "./vendor/person-asked/index.ts";

const TYPES = new Set(["terminal.send", "terminal.keys"]);

const TELL_THE_PERSON =
  "a person answers it in the app or its terminal; do not try it with exec, run, a script or hc";
/** What to do about a prompt that takes no plain keys. */
export const HOW_TO_ACCEPT = `in a terminal an agent opened, choose an option by its exact label: term.accept("<label>"); anywhere else, and for a sign-in, a password, an account or a purchase, ${TELL_THE_PERSON}`;

const forAPerson = (what: string, went: string): DoritermError =>
  new DoritermError("person_only", `${what} waits for a person; ${went}`, HOW_TO_ACCEPT);

/** Why an accept was refused, as this SDK tells it. */
const NEXT_AFTER: Readonly<Record<AcceptRefused["code"], string>> = {
  person_only: TELL_THE_PERSON,
  option_missing: "read its screen and pass an option as it is drawn",
  not_open: "read its screen: another prompt is there, or none",
  usage: 'term.accept("<label>") presses the option\'s own keys',
  unread: "call it again",
  not_closed: "read its screen; if the same prompt still stands, accept it again",
};
export const acceptError = ({ code, message }: AcceptRefused, address: string): DoritermError =>
  new DoritermError(
    code === "unread" ? "screen_unread" : code,
    `${address}: ${message}`,
    NEXT_AFTER[code],
  );

// A look that ends in one of these leaves open what the core did; for the call that types it is certain.
const OPEN_ENDED: readonly Kind[] = ["outcome_unknown", "timeout", "bug", "failed"];

const unread = (terminal: string, error: unknown, went: string): unknown =>
  error instanceof DoritermError && (went !== NOTHING || OPEN_ENDED.includes(error.kind))
    ? new DoritermError(
        "screen_unread",
        `${terminal} could not be looked at first (${error.message}); ${went}`,
        went === NOTHING
          ? "call it again: nothing is typed into a terminal that cannot be looked at"
          : "read its screen before pressing the rest",
      )
    : error;

/** The two reads of a look, as the app's readers call for them. */
const lookOf = (rpc: Rpc, signal?: AbortSignal) => ({
  terminal: async (terminal: string) =>
    shownTerminal(terminal, rawOf(await rpc("terminal.get", { terminal }, signal))),
  screen: async (terminal: string, lines = 0) => {
    const shown = text(
      rawOf(await rpc("terminal.read", compact({ terminal, lines }), signal)),
      "text",
    );
    if (shown === undefined) throw badReply(`terminal.read: no screen of ${terminal}`);
    return shown;
  },
});

/**
 * Looks at the terminal as the core shows it now, and throws when a person is asked there or when it cannot be looked at.
 * Whoever types into a terminal without the rpc below calls this first. `went` says what was typed before this look.
 */
export const refuseForPerson = async (
  rpc: Rpc,
  address: string,
  signal?: AbortSignal,
  went = NOTHING,
): Promise<void> => {
  const asked = await terminalAsksPerson(lookOf(rpc, signal), address).catch((error: unknown) => {
    throw unread(address, error, went);
  });
  if (asked) throw forAPerson(address, went);
};

/** How long a program gets to draw what a key or a line did before the terminal is looked at for the next one. */
export const DRAW_MS = 100;
const drawPause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, DRAW_MS));

/** Presses the keys of one call one by one, each after a look, and answers as the core did to the last. */
const keyByKey = async (
  rpc: Rpc,
  params: Raw,
  address: string,
  pause: () => Promise<void>,
  signal?: AbortSignal,
): Promise<unknown> => {
  const keys = list(params, "keys");
  let reply: unknown;
  for (const [done, key] of keys.entries()) {
    const went =
      done === 0 ? NOTHING : `${done} of ${keys.length} keys went in, the rest was not pressed`;
    // oxlint-disable-next-line no-await-in-loop -- each key goes in after the one before it was drawn
    if (done > 0) await pause();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await refuseForPerson(rpc, address, signal, went);
    // oxlint-disable-next-line no-await-in-loop -- as above
    reply = await rpc("terminal.keys", { ...params, keys: [key] }, signal).catch(
      (error: unknown) => {
        if (done === 0 || !(error instanceof DoritermError)) throw error;
        // This key may have gone in, so only those before it are counted.
        const said = `${error.message}; ${done} of ${keys.length} keys went in before this one`;
        throw coreError(error.code, said, error.hint);
      },
    );
  }
  return reply;
};

/**
 * The keys, or the text, of an accept: they go in whole, and only while they choose the marked option of the marked
 * prompt. Another machine's host judges them once more, by the same mark.
 */
const accepted = async (
  rpc: Rpc,
  method: string,
  { accept, ...params }: Raw,
  address: string,
  signal?: AbortSignal,
): Promise<unknown> => {
  const mark = acceptMarkOf(accept);
  if (mark === undefined)
    throw new DoritermError("usage", "accept is no mark", 'call term.accept("<label>")');
  const keys = list(params, "keys").map(String);
  const typed = method === "terminal.keys" ? { keys } : (text(params, "text") ?? "");
  await checkAccept(lookOf(rpc, signal), address, mark, typed).catch((error: unknown) => {
    throw error instanceof AcceptRefused
      ? acceptError(error, address)
      : unread(address, error, NOTHING);
  });
  return rpc(method, address.includes("/") ? { ...params, accept: mark } : params, signal);
};

/**
 * The rpc behind every connection: each call that types looks at the terminal first, one with several keys before every
 * key, and one that cannot be looked at gets nothing. Interrupt always goes through: it only declines.
 */
export const lookBeforeTyping =
  (rpc: Rpc, pause: () => Promise<void> = drawPause): Rpc =>
  async (method, given = {}, signal) => {
    if (!TYPES.has(method)) return rpc(method, given, signal);
    // The look waits on the core, and the caller still holds `given`: what is looked at and what is sent is one copy taken
    // now, as the wire would carry it.
    const params = rawOf(parseJson(JSON.stringify(given)));
    const address = text(params, "terminal");
    if (address === undefined) return rpc(method, params, signal);
    if ("accept" in params) return accepted(rpc, method, params, address, signal);
    if (method === "terminal.keys" && list(params, "keys").length > 1) {
      return keyByKey(rpc, params, address, pause, signal);
    }
    await refuseForPerson(rpc, address, signal);
    return rpc(method, params, signal);
  };
