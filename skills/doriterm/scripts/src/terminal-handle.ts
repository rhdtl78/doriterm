// A terminal handle: read it, talk to it, wait on it, and end it. Every call that changes a
// terminal refuses one a person opened (terminals.ts, openerOf).
import { acceptOption, type AcceptOutcome } from "./accept-prompt.ts";
import { checkConversation, readConversation, type Conversation } from "./conversation.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, NEXT_STEP } from "./errors.ts";
import { compact, count, flag, rawOf, text } from "./json.ts";
import { hcAddress, type Rpc } from "./rpc.ts";
import { signalName } from "./signals.ts";
import {
  checkExpected,
  checkOccupant,
  claimKey,
  releaseKey,
  sentLabel,
  typedNothing,
  type Occupant,
} from "./send-guard.ts";
import {
  getTerminal,
  isProtected,
  parseTerminal,
  type Labels,
  type Terminal,
  unlessGone,
} from "./terminals.ts";

export type SendOptions = {
  readonly wait?: boolean;
  readonly force?: boolean;
  readonly ifStatus?: "idle" | "working";
  readonly timeoutSeconds?: number;
  /** Who must hold the terminal; any difference is `occupant_mismatch` and nothing is typed. */
  readonly expect?: Occupant;
  /** Deliver once: a key this terminal already took makes the send `duplicate` and types nothing. */
  readonly key?: string;
  /**
   * For a prompt with a row that takes typed words: that row's exact label, and the text goes into it. The rules of
   * `accept()` hold; of the other options only `expect` goes with it.
   */
  readonly accept?: string;
};
/** `accept`: the exact label of the option these keys choose; with any other keys nothing is pressed. */
export type KeysOptions = { readonly accept: string };
export type WaitOptions = { readonly output?: string; readonly timeoutSeconds?: number };
export type WaitOutcome = {
  readonly ended: boolean;
  readonly reason: string;
  readonly status: string | undefined;
  readonly exitCode: number | undefined;
  /** The signal that ended the program (2 after an interrupt); exitCode is then undefined. */
  readonly signal: number | undefined;
  readonly signalName: string | undefined;
};
export type SendOutcome = {
  readonly started: boolean | undefined;
  readonly turn: number;
  readonly wait: WaitOutcome | undefined;
  /**
   * True when another send has this one's key; nothing was typed. That send may have failed or died
   * before typing, so read the terminal before relying on it.
   */
  readonly duplicate: boolean;
};
export type TerminalHandle = {
  readonly address: string;
  get(): Promise<Terminal>;
  read(lines?: number): Promise<string>;
  /** The conversation its agent is in now, or why that cannot be known; its id goes in a send's `expect`. */
  conversation(): Promise<Conversation>;
  send(message: string, options?: SendOptions): Promise<SendOutcome>;
  keys(...keys: readonly (string | KeysOptions)[]): Promise<void>;
  /**
   * Chooses an option of the prompt that stands in this terminal, by its exact label (the labels to check, in a list of
   * boxes), and reads back that the prompt closed. Only in a terminal an agent opened; a sign-in, a password, an account
   * and a purchase stay a person's.
   */
  accept(option: string | readonly string[]): Promise<AcceptOutcome>;
  interrupt(): Promise<string>;
  wait(options?: WaitOptions): Promise<WaitOutcome>;
  label(labels: Labels): Promise<Terminal>;
  kill(): Promise<Terminal>;
  remove(): Promise<void>;
  close(): Promise<void>;
};

const waitOutcome = (value: unknown): WaitOutcome => {
  const raw = rawOf(value);
  const signal = count(raw, "signal");
  return {
    ended: flag(raw, "ended"),
    reason: text(raw, "reason") ?? "unknown",
    status: text(raw, "status"),
    exitCode: count(raw, "exit_code"),
    signal,
    signalName: signalName(signal),
  };
};

/** The terminal at `address`; refused when a person opened it. */
export const ownedOrRefuse = async (
  rpc: Rpc,
  address: string,
  action: string,
): Promise<Terminal> => {
  const terminal = await getTerminal(rpc, address);
  if (isProtected(terminal)) {
    const who = terminal.name ?? "unnamed";
    throw new DoritermError(
      "protected",
      `${address} (${who}) was opened by a person; refusing to ${action} it`,
      NEXT_STEP.protected,
    );
  }
  return terminal;
};

export const terminalHandle = (rpc: Rpc, address: string, caller?: string): TerminalHandle => {
  const target = { terminal: hcAddress(address) };
  const sendInto = async (
    label: string,
    message: string,
    { accept: _label, expect, ...others }: SendOptions,
  ): Promise<SendOutcome> => {
    const [other] = Object.keys(compact(others));
    if (other !== undefined)
      throw new DoritermError(
        "usage",
        `send takes accept without ${other}`,
        "an accept is made once",
      );
    checkOccupant(await getTerminal(rpc, address), expect);
    if (expect?.conversation !== undefined)
      await checkConversation(rpc, address, expect.conversation);
    await acceptOption(rpc, address, { labels: [label], text: message });
    const { turn } = await getTerminal(rpc, address);
    return { started: true, turn, wait: undefined, duplicate: false };
  };
  return {
    address,
    get: () => getTerminal(rpc, address),
    read: async (lines = 0) =>
      text(rawOf(await rpc("terminal.read", { ...target, lines })), "text") ?? "",
    conversation: () => readConversation(rpc, address),
    send: async (message, options = {}) => {
      checkOptions(fail, "send", options, [
        "wait",
        "force",
        "ifStatus",
        "timeoutSeconds",
        "expect",
        "key",
        "accept",
      ]);
      checkExpected(options.expect);
      if (options.accept !== undefined) return sendInto(options.accept, message, options);
      const sent = options.key === undefined ? undefined : sentLabel(options.key);
      const terminal = await ownedOrRefuse(rpc, address, "send to");
      checkOccupant(terminal, options.expect);
      const claim = sent === undefined ? undefined : await claimKey(rpc, terminal, sent);
      if (sent !== undefined && claim === undefined) {
        return { started: undefined, turn: terminal.turn, wait: undefined, duplicate: true };
      }
      const params = compact({
        ...target,
        text: message,
        wait: options.wait,
        force: options.force,
        if: options.ifStatus,
        timeout: options.timeoutSeconds,
        caller,
      });
      let asked = false;
      const type = async (): Promise<unknown> => {
        // Last, right before the text goes: hc cannot check it, so a switch from here on is not seen.
        const conversation = options.expect?.conversation;
        if (conversation !== undefined) await checkConversation(rpc, address, conversation);
        asked = true;
        return rpc("terminal.send", params);
      };
      const reply = rawOf(
        await type().catch(async (error: unknown) => {
          // A send whose outcome is lost keeps its key, so it is read, not resent.
          // A key that cannot be freed stays taken; why the send was refused says more than that does.
          if (claim !== undefined && (!asked || typedNothing(error)))
            await releaseKey(rpc, terminal, claim).catch(() => undefined);
          throw error;
        }),
      );
      const started = reply["started"];
      return {
        started: typeof started === "boolean" ? started : undefined,
        turn: count(reply, "turn") ?? 0,
        wait:
          reply["wait"] === undefined || reply["wait"] === null
            ? undefined
            : waitOutcome(reply["wait"]),
        duplicate: false,
      };
    },
    keys: async (...given) => {
      const keys = given.filter((each) => typeof each === "string");
      const [options, ...more] = given.filter((each) => typeof each !== "string");
      if (options !== undefined) {
        checkOptions(fail, "keys", options, ["accept"]);
        if (more.length > 0 || given.at(-1) !== options)
          throw new DoritermError(
            "usage",
            "keys takes its options once, last",
            "keys(...names, { accept })",
          );
        await acceptOption(rpc, address, { labels: [options.accept] }, { keys });
        return;
      }
      await ownedOrRefuse(rpc, address, "press keys in");
      await rpc("terminal.keys", { ...target, keys });
    },
    accept: (option) =>
      acceptOption(rpc, address, { labels: typeof option === "string" ? [option] : option }),
    interrupt: async () => {
      await ownedOrRefuse(rpc, address, "interrupt");
      return text(rawOf(await rpc("terminal.interrupt", target)), "outcome") ?? "unknown";
    },
    wait: async (options = {}) => {
      checkOptions(fail, "wait", options, ["output", "timeoutSeconds"]);
      return waitOutcome(
        await rpc(
          "terminal.wait",
          compact({ ...target, output: options.output, timeout: options.timeoutSeconds, caller }),
        ),
      );
    },
    label: async (labels) => {
      await ownedOrRefuse(rpc, address, "relabel");
      return parseTerminal(await rpc("terminal.label", { ...target, labels }));
    },
    kill: async () => {
      const terminal = await ownedOrRefuse(rpc, address, "kill");
      const ended = await unlessGone(rpc("terminal.kill", target));
      return ended === undefined ? { ...terminal, state: "finished" } : parseTerminal(ended);
    },
    remove: async () => {
      const terminal = await ownedOrRefuse(rpc, address, "remove");
      if (terminal.state === "live") {
        throw new DoritermError(
          "live",
          `${address} is still running; only an ended terminal is removed`,
          "end it with term.kill() first, or term.close() to kill and remove it at once",
        );
      }
      await unlessGone(rpc("terminal.rm", target));
    },
    close: async () => {
      const terminal = await ownedOrRefuse(rpc, address, "close");
      if (terminal.state === "live") await unlessGone(rpc("terminal.kill", target));
      await unlessGone(rpc("terminal.rm", target));
    },
  };
};
