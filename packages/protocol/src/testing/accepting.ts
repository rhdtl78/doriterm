import { readFileSync } from "node:fs";
import type { Status, Terminal } from "../__generated__/hc-api.ts";
import { acceptPrompt, AcceptRefused, checkAccept } from "../approval-accept.ts";
import { MemoryApprovalCore } from "./approval-core.ts";
import { CLAUDE_BLOCKED, terminalAt } from "./approval-terminal.ts";

export const recorded = (name: string, size = "200x120") =>
  readFileSync(`${import.meta.dir}/claude-screens/2.1.356-${size}-${name}.txt`, "utf8");
export const personOnly = (name: string) => readFileSync(`${import.meta.dir}/person-only-screens/${name}.txt`, "utf8");
export const TRUST = recorded("trust-folder");
export const BASH = recorded("bash-1lines-no-phone-yet");
export const PLAN = recorded("plan-short-no-phone-yet");
export const CHOICE = recorded("question-single-choice-no-phone-yet");
export const CHOICE_OPEN = recorded("ask-typed-open");
export const BOXES = recorded("ask-boxes-checked");
export const BOXES_READY = recorded("ask-boxes-submit");
export const QUESTION: Status = { ...CLAUDE_BLOCKED, kind: "question" };
export const YES = "Yes, I trust this folder";
export const WHO = { by: "an agent", client: "c1" };
export const pause = () => Promise.resolve();

/** A terminal another terminal started, unless told otherwise. */
export const agents = (status: Status = CLAUDE_BLOCKED, facts: Partial<Terminal> = {}): Terminal => ({
  ...terminalAt("t3", status),
  name: "spawned-0a1b2c3d4e5f",
  ...facts,
});

export function machine(terminal: Terminal, screen: string, after: string | null = "$ ") {
  const core = new MemoryApprovalCore(terminal, screen);
  if (after !== null) core.showAfterKeys(after);
  return machineOver(core);
}

/** A core whose keys and text go in only as {@link checkAccept} lets them, as the SDK and a host do it. */
export function machineOver(core: MemoryApprovalCore, wait: (ms: number) => Promise<void> = pause) {
  const accept = (labels: readonly string[], more: { text?: string; keys?: readonly string[] } = {}) =>
    acceptPrompt(
      {
        terminal: (at) => core.terminal(at),
        screen: (at, history) => core.screen(at, history),
        doc: (name, on) => core.doc(name, on),
        setDoc: (name, on, value, version) => core.setDoc(name, on, value, version),
        keys: async (at, keys, mark) => {
          await checkAccept(core, at, mark, { keys });
          await core.keys(at, keys);
        },
        send: async (at, text, mark) => {
          await checkAccept(core, at, mark, text);
          await core.send(at, text);
        },
      },
      "t3",
      { labels, ...(more.text === undefined ? {} : { text: more.text }) },
      { who: WHO, pause: wait, ...(more.keys === undefined ? {} : { keys: more.keys }) },
    );
  return { core, accept, keys: () => core.pressed.flatMap(({ keys }) => keys) };
}

export const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return "accepted";
  } catch (error) {
    if (error instanceof AcceptRefused) return error.code;
    throw error;
  }
};
