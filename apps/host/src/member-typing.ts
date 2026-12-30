import { type AcceptMark, acceptMarkOf, type HcMethod } from "@doriface/protocol";
import type { CoreLook } from "./core-look.ts";
import { field, type Rpc } from "./rpc-lines.ts";

/** Each of the core's calls, with whether it types into a terminal that is there: a new one does not compile unjudged. */
const TYPES: Readonly<Record<HcMethod, boolean>> = {
  hello: false,
  "server.status": false,
  "server.stop": false,
  "server.restart": false,
  "terminal.run": false,
  "templates.list": false,
  "terminal.list": false,
  "terminal.get": false,
  "terminal.kill": false,
  "terminal.rm": false,
  "terminal.keep": false,
  "terminal.label": false,
  "terminal.read": false,
  // The person's own keyboard: what is typed into an open terminal is not a call.
  "terminal.attach": false,
  "terminal.send": true,
  "terminal.wait": false,
  "terminal.keys": true,
  // The program's stop key, no other.
  "terminal.interrupt": false,
  "terminal.put": false,
  "machine.exec": false,
  "file.read": false,
  "file.write": false,
  "file.edit": false,
  "doc.get": false,
  "doc.set": false,
  "events.subscribe": false,
  "machine.add": false,
  "machine.list": false,
  "machine.connect": false,
  "machine.rename": false,
  "machine.rm": false,
  "rpc.discover": false,
};

/** Whether this host knows the call to type or not; undefined for one it does not know. */
const typesBy = (method: string): boolean | undefined =>
  Object.hasOwn(TYPES, method) ? TYPES[method as HcMethod] : undefined;

/**
 * The terminal a call would type into: a core newer than this host may have a call it does not know, which counts as
 * typing when it names a terminal.
 */
export function typedBy({ method, params }: Rpc): string | undefined {
  const terminal = field(params, "terminal");
  return typeof method === "string" && typeof terminal === "string" && (typesBy(method) ?? true) ? terminal : undefined;
}

/** The most keys one call may have: each takes a look and a pause, and the calls behind it wait. */
export const MAX_KEYS = 64;
const isKeys = (keys: unknown): keys is readonly string[] =>
  Array.isArray(keys) && keys.length <= MAX_KEYS && keys.every((key) => typeof key === "string");

/** The mark of an accept, and what the call types with it. */
export interface Accepted {
  readonly mark: AcceptMark;
  readonly typed: Parameters<CoreLook["accepts"]>[2];
}

/**
 * What an accept types, by the method that types it: the keys of `terminal.keys`, the text of `terminal.send`. Undefined
 * for a call without a mark, without what its method types, or of any other method.
 */
function acceptedBy({ method, params }: Rpc): Accepted | undefined {
  const mark = acceptMarkOf(field(params, "accept"));
  const [keys, text] = [field(params, "keys"), field(params, "text")];
  if (mark === undefined) return undefined;
  if (method === "terminal.keys" && isKeys(keys)) return { mark, typed: { keys } };
  return method === "terminal.send" && typeof text === "string" ? { mark, typed: text } : undefined;
}

/**
 * Whether a call is one this host cannot judge: its params are no object by name, or it types, or may type, without a
 * plain terminal, or its keys are no list of words, at most {@link MAX_KEYS}, or it has an `accept` this host has no
 * rule for ({@link acceptedBy}). An answer has no method and is no call.
 */
export function isUnclear(call: Rpc): boolean {
  const { method, params } = call;
  if (method === undefined) return false;
  if (typeof method !== "string" || (params != null && (typeof params !== "object" || Array.isArray(params))))
    return true;
  const terminal = field(params, "terminal");
  if (method === "terminal.keys" && !isKeys(field(params, "keys"))) return true;
  if (field(params, "accept") !== undefined && acceptedBy(call) === undefined) return true;
  if (typeof terminal === "string") return false;
  return typesBy(method) ?? (method.startsWith("terminal.") || terminal != null);
}

export const UNCLEAR = {
  code: -32600,
  message: `a call from another machine names its params and its terminal, and has at most ${MAX_KEYS} keys, each a word`,
  data: { kind: "invalid_request" },
};

/** A call that types: its terminal, and for one with several keys each of them. */
export interface Typing {
  readonly call: Rpc;
  readonly terminal: string;
  readonly keys: readonly unknown[];
  /** An accept: the call goes in whole, once {@link CoreLook.accepts} lets it. */
  readonly accept?: Accepted | undefined;
}

export function typingOf(call: Rpc): Typing | undefined {
  const terminal = typedBy(call);
  if (terminal === undefined) return undefined;
  const accept = acceptedBy(call);
  if (accept === undefined) {
    const keys = call.method === "terminal.keys" ? field(call.params, "keys") : undefined;
    return { call, terminal, keys: isKeys(keys) ? keys : [] };
  }
  const { typed } = accept;
  // Only what is judged goes on. The program waits on its dialog, where the core takes text by force alone.
  const params = typeof typed === "string" ? { terminal, text: typed, force: true } : { terminal, keys: typed.keys };
  return { call: { ...call, params }, terminal, keys: [], accept };
}

/** A terminal another machine starts here gets no notes typed about it into any terminal. */
export const withoutNotes = (call: Rpc): Rpc | undefined =>
  call.method === "terminal.run" ? { ...call, params: { ...Object(call.params), no_notify: true } } : undefined;
