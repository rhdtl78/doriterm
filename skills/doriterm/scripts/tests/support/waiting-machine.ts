// A machine for dt.agents.waiting / dt.agents.answer tests (#93): a scratch HOME holding one omo
// session record with an open question, a fake core whose machine.exec runs a real shell there (so
// the record reader and the thread-SDK sender run as they do on a machine), and a stand-in thread
// SDK where omo unpacks its runtime. The stand-in's send() records its arguments and lands as the
// engine records a delivery, unless HOME holds `swallow` (delivered, never recorded), `hold` (held
// behind the person's hold) or `refuse`;
// its list() answers the threads in HOME/threads.json (at first the session, held by an engine that
// takes an answer), or refuses when HOME holds `unlisted`.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { waitingApi } from "../../src/agents-waiting.ts";
import { ANSWER_ENGINE_SINCE } from "../../src/omo-engine.ts";
import { coreError, DoritermError } from "../../src/errors.ts";
import { fromBase64, list, rawOf, text, toBase64, type Raw } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";
import { terminalHandle } from "../../src/terminal-handle.ts";
import { lookBeforeTyping } from "../../src/type-guard.ts";

export const THREAD = "01a215d8-0000-7000-8000-000000000001";
export const REQUEST = "toolu_question_1";
export const QUESTION = {
  question: "Retire this lane's goal?",
  header: "Lane handoff",
  multiSelect: false,
  options: [
    { label: "Retire it", description: "end the goal" },
    { label: "Keep this lane", description: "keep going" },
  ],
};

export const line = (value: Raw): string => `${JSON.stringify(value)}\n`;

const RECORD = [
  { type: "session", id: THREAD, timestamp: "2026-11-27T07:00:00.000Z", cwd: "/w" },
  { type: "session_info", name: "thread-tool-familiar-args-s" },
  {
    type: "message",
    timestamp: "2026-11-27T07:09:00.000Z",
    message: {
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id: REQUEST,
          name: "ask_user_question",
          arguments: { questions: [QUESTION], waitForAnswer: false },
        },
      ],
    },
  },
  {
    type: "message",
    timestamp: "2026-11-27T07:09:01.000Z",
    message: {
      role: "toolResult",
      toolCallId: REQUEST,
      toolName: "ask_user_question",
      details: { accepted: true, requestId: REQUEST, status: "pending" },
    },
  },
];

const THREAD_SDK = `import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
export const createThreadSdk = async ({ agentDir }) => ({
  send: async (args) => {
    const home = process.env.HOME;
    if (existsSync(home + "/refuse")) return { kind: "error", error: { code: "not_found", message: "no such thread" } };
    appendFileSync(home + "/sent.jsonl", JSON.stringify({ agentDir, ...args }) + "\\n");
    if (existsSync(home + "/hold")) return { kind: "ok", delivery: { kind: "held" }, delivery_id: "d-1" };
    if (existsSync(home + "/swallow")) return { kind: "ok", delivery: { kind: "started" } };
    const dir = home + "/.omo/agent/sessions/--w--";
    const name = readdirSync(dir).find((each) => each.includes(args.thread));
    appendFileSync(dir + "/" + name, JSON.stringify({ type: "custom_message", customType: "session_control_delivery", content: args.text }) + "\\n");
    return { kind: "ok", delivery: { kind: "started" }, delivery_id: "d-1" };
  },
  list: async (args) => {
    const home = process.env.HOME;
    if (existsSync(home + "/unlisted")) return { kind: "error", error: { code: "store_unavailable", message: "no listing" } };
    const threads = existsSync(home + "/threads.json") ? JSON.parse(readFileSync(home + "/threads.json", "utf8")) : [];
    return { kind: "ok", threads, all_scope: args.all_scope };
  },
  dispose: async () => {},
});
`;

export type Term = {
  readonly address: string;
  readonly name?: string;
  /** The terminal it was started from. */
  readonly parent?: string;
  readonly status?: Raw;
  readonly statusMs?: number;
  readonly screen?: string;
  /** What it is once a message or a key goes in; by default at work, `gone` when it exits and is removed. */
  readonly then?: Omit<Term, "address"> | "gone";
};

const wire = (term: Term): Raw => ({
  address: term.address,
  name: term.name ?? null,
  parent: term.parent ?? null,
  state: "live",
  labels: {},
  cwd: "/w",
  argv: ["omo"],
  ...(term.status === undefined ? {} : { status: term.status, status_ms: term.statusMs ?? 1 }),
});

const stringsOf = (raw: Raw): Record<string, string> =>
  Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );

export const waitingMachine = (terms: readonly Term[] = []) => {
  const home = mkdtempSync(join(tmpdir(), "dt-waiting-"));
  const sessions = join(home, ".omo", "agent", "sessions", "--w--");
  mkdirSync(sessions, { recursive: true });
  const record = join(sessions, `2026-11-27T07-00-00-000Z_${THREAD}.jsonl`);
  writeFileSync(record, RECORD.map(line).join(""));
  const sdkDir = join(home, ".omo", "binary-runtime", "9.9.9", "plugin", "runtime", "thread-sdk");
  mkdirSync(sdkDir, { recursive: true });
  writeFileSync(join(sdkDir, "sdk.js"), THREAD_SDK);
  const lists = (...threads: readonly Raw[]): void =>
    writeFileSync(join(home, "threads.json"), JSON.stringify(threads));
  lists({ thread: THREAD, state: "idle", engine_version: ANSWER_ENGINE_SINCE });
  const typed: string[] = [];
  const pressed: string[] = [];
  /** The mark that went to the core with each press. */
  const marks: unknown[] = [];
  /** The methods asked of the core, in order. */
  const called: string[] = [];
  const docs = new Map<string, { readonly value: unknown; readonly version: number }>();
  const live = new Map(terms.map((each) => [each.address, each]));
  const rpc: Rpc = async (method, params = {}) => {
    const address = text(params, "terminal") ?? "";
    called.push(method);
    if (method === "terminal.list")
      return { terminals: [...live.values()].map(wire), machines: [] };
    const term = live.get(address);
    if (method.startsWith("terminal.") && term === undefined)
      throw coreError("not_found", `hc ${method}: no terminal "${address}"`);
    if (method === "terminal.get" && term !== undefined) return wire(term);
    if (method === "terminal.read" && term !== undefined) return { text: term.screen ?? "" };
    if (["terminal.send", "terminal.keys"].includes(method) && term !== undefined) {
      if (method === "terminal.keys") {
        pressed.push(`${address}:${list(params, "keys").join(",")}`);
        marks.push(params["accept"]);
      } else typed.push(`${address}:${text(params, "text") ?? ""}`);
      const { name, parent } = term;
      const next = term.then ?? { status: { state: "working" }, statusMs: 2 };
      if (next === "gone") live.delete(address);
      else
        live.set(address, {
          ...(name === undefined ? {} : { name }),
          ...(parent === undefined ? {} : { parent }),
          ...next,
          address,
        });
      return { started: true, status: null, turn: 1 };
    }
    if (method === "doc.get" || method === "doc.set") {
      const name = `${text(params, "on") ?? ""}:${text(params, "name") ?? ""}`;
      const now = docs.get(name) ?? { value: null, version: 0 };
      if (method === "doc.get") return now;
      if (params["version"] !== now.version) throw coreError("conflict", `${name} moved`);
      docs.set(name, { value: params["value"], version: now.version + 1 });
      return { version: now.version + 1 };
    }
    if (method === "machine.exec") {
      const child = Bun.spawn(["sh", "-c", text(params, "line") ?? ""], {
        env: { ...process.env, ...stringsOf(rawOf(params["env"])), HOME: home },
        stdin: new TextEncoder().encode(fromBase64(text(params, "input") ?? "")),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { code, stdout: toBase64(stdout), stderr: toBase64(stderr), ms: 1 };
    }
    throw new DoritermError("missing", `the fake core has no ${method} ${address}`, "add it");
  };
  const guarded = lookBeforeTyping(rpc, async () => {});
  const api = waitingApi(guarded, undefined, { sleep: async () => {}, readBacks: 3 });
  return {
    home,
    record,
    typed,
    pressed,
    marks,
    called,
    api,
    /** The same core with its guard, for calls beside the answer. */
    rpc: guarded,
    terminal: (address: string) => terminalHandle(guarded, address),
    lists,
    firstRow: async () => {
      const [row] = (await api.waiting()).rows;
      if (row === undefined) throw new Error("nothing waits");
      return row;
    },
    firstTerminal: async () => {
      const row = (await api.waiting()).rows.find((each) => each.terminal !== undefined);
      if (row === undefined) throw new Error("no terminal waits");
      return row;
    },
    /** The program moves on by itself, as when the person answers it. */
    becomes: (term: Term): void => {
      live.set(term.address, term);
    },
    sdkSends: (): string => {
      try {
        return readFileSync(join(home, "sent.jsonl"), "utf8");
      } catch {
        return "";
      }
    },
    [Symbol.dispose]: () => rmSync(home, { recursive: true, force: true }),
  };
};

export const codeOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );
