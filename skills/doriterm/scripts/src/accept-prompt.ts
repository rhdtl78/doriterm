// Accepting the prompt that stands in a terminal an agent opened (#5574), by the exact label of one of its options. The
// app's own code finds the option, presses its keys once across every client and sees the prompt close
// (src/vendor/person-asked/approval-accept.ts); this is that code over the SDK's connection.
import { coreError, DoritermError } from "./errors.ts";
import { compact, count, rawOf, text } from "./json.ts";
import { hcAddress, type Rpc } from "./rpc.ts";
import { badReply, shownTerminal } from "./shown-terminal.ts";
import { acceptError } from "./type-guard.ts";
import {
  approvalClock,
  type Acceptance,
  type AcceptCore,
  type AcceptMark,
  acceptPrompt,
  AcceptRefused,
  HcRpcError,
  isConflict,
  parseJson,
} from "./vendor/person-asked/index.ts";

export type AcceptOutcome = { readonly terminal: string; readonly labels: readonly string[] };

const WHO = { by: "an agent", client: crypto.randomUUID() };
/** One for the process: how long it has seen another client's claim counts over all its calls. */
const clock = approvalClock();

/** An error of this SDK as the app's code knows one. A host that pressed some of the keys says how many. */
const asRpcError = (error: unknown): unknown => {
  if (!(error instanceof DoritermError)) return error;
  const { code: kind, message, hint } = error;
  const pressed = /\bkeys went in/.test(message) ? {} : { pressed: 0 };
  return new HcRpcError({ code: -32_000, message, data: { kind, hint, ...pressed } });
};

const coreOf = (rpc: Rpc): AcceptCore => {
  const call = async (method: string, params: object) => {
    try {
      return rawOf(await rpc(method, compact({ ...params })));
    } catch (error) {
      throw asRpcError(error);
    }
  };
  return {
    terminal: async (terminal) => shownTerminal(terminal, await call("terminal.get", { terminal })),
    screen: async (terminal, lines = 0) => {
      const shown = text(await call("terminal.read", { terminal, lines }), "text");
      if (shown === undefined) throw badReply(`terminal.read: no screen of ${terminal}`);
      return shown;
    },
    keys: async (terminal, keys, accept: AcceptMark) =>
      void (await call("terminal.keys", { terminal, keys, accept })),
    send: async (terminal, message, accept: AcceptMark) =>
      void (await call("terminal.send", { terminal, text: message, force: true, accept })),
    doc: async (name, on) => {
      const doc = await call("doc.get", { name, on });
      return {
        value: parseJson(JSON.stringify(doc["value"] ?? null)),
        version: count(doc, "version") ?? 0,
      };
    },
    setDoc: async (name, on, value, version) => {
      try {
        await call("doc.set", { name, on, value, version });
        return "ok";
      } catch (error) {
        if (isConflict(error)) return "conflict";
        throw error;
      }
    },
  };
};

/** Accepts by label and reads back that the prompt closed; a DoritermError says why not, and whether anything was typed. */
export const acceptOption = async (
  rpc: Rpc,
  address: string,
  acceptance: Acceptance,
  options: {
    readonly keys?: readonly string[];
    readonly pause?: ((ms: number) => Promise<void>) | undefined;
  } = {},
): Promise<AcceptOutcome> => {
  try {
    return await acceptPrompt(coreOf(rpc), hcAddress(address), acceptance, {
      who: WHO,
      clock,
      ...options,
    });
  } catch (error) {
    if (error instanceof AcceptRefused) throw acceptError(error, address);
    if (error instanceof HcRpcError) throw coreError(error.kind, error.message, error.hint);
    throw error;
  }
};
