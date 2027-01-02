import { describe, expect, test } from "bun:test";
import type { Terminal } from "./__generated__/hc-api.ts";
import { type AcceptMark, acceptMarkOf, checkAccept, markAccept } from "./approval-accept.ts";
import { markApproval } from "./approval-prompt.ts";
import { HcRpcError } from "./jsonrpc.ts";
import {
  recorded,
  personOnly,
  TRUST,
  BASH,
  PLAN,
  CHOICE,
  CHOICE_OPEN,
  BOXES,
  BOXES_READY,
  QUESTION,
  YES,
  agents,
  machine,
  machineOver,
  codeOf,
} from "./testing/accepting.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";
import { CLAUDE_BLOCKED } from "./testing/approval-terminal.ts";
import { CODEX_NOTES_SCREEN, CODEX_QUESTION_SCREEN } from "./testing/prompt-screens.ts";
import { TrustProgram } from "./testing/trust-program.ts";

describe("an option is chosen by its exact label", () => {
  test.each([
    ["a permission", CLAUDE_BLOCKED, BASH, "Yes", ["1"]],
    ["a plan", CLAUDE_BLOCKED, PLAN, "Yes, manually approve edits", ["2"]],
    ["a choice", QUESTION, CHOICE, "SQLite", ["2"]],
  ] as const)("%s", async (_, status, screen, label, keys) => {
    const box = machine(agents(status), screen);
    expect(await box.accept([label])).toEqual({ terminal: "t3", labels: [label] });
    expect(box.keys()).toEqual([...keys]);
    expect(box.core.sent).toEqual([]);
  });

  test.each([
    ["a part of it", CLAUDE_BLOCKED, TRUST, ["Yes"]],
    ["other letters", CLAUDE_BLOCKED, TRUST, [YES.toLowerCase()]],
    ["its number", CLAUDE_BLOCKED, BASH, ["1"]],
    ["words of one's own to a plan", CLAUDE_BLOCKED, PLAN, ["Use another table"]],
    ["words of one's own to a choice", QUESTION, CHOICE, ["MongoDB"]],
    ["two of one choice", QUESTION, CHOICE, ["Postgres", "SQLite"]],
    ["one box twice", QUESTION, BOXES, ["Lint", "Lint"]],
    ["none", CLAUDE_BLOCKED, BASH, []],
    ["a row for typed text, without any", CLAUDE_BLOCKED, PLAN, ["Tell Claude what to change"]],
  ] as const)("%s is no label: nothing is typed", async (_, status, screen, labels) => {
    const box = machine(agents(status), screen);
    expect(await codeOf(box.accept(labels))).toBe("option_missing");
    expect([box.keys(), box.core.sent, box.core.docNames()]).toEqual([[], [], []]);
  });

  test("a refusal names the options as they are drawn", async () => {
    const refused = machine(agents(), TRUST).accept(["Yes"]);
    await expect(refused).rejects.toThrow(`"No, exit", "${YES}"`);
  });

  test("the caller's own keys go in only when they are the option's", async () => {
    const program = new TrustProgram();
    const box = machineOver(program, program.pause);
    expect(await codeOf(box.accept([YES], { keys: ["enter"] }))).toBe("usage");
    expect(box.keys()).toEqual([]);
    await box.accept([YES], { keys: ["down", "enter"] });
    expect(box.keys()).toEqual(["down", "enter"]);
  });
});

describe("text and boxes", () => {
  test("text goes into the row its label names, once it is open", async () => {
    const box = machine(agents(QUESTION), CHOICE, CHOICE_OPEN);
    const accepted = box.accept(["Type something else"], { text: "MongoDB, please" });
    // The question stands until its text is in.
    expect(await codeOf(accepted)).toBe("not_closed");
    expect([box.keys(), box.core.sent]).toEqual([["3"], [{ address: "t3", text: "MongoDB, please" }]]);
  });

  test("text goes with no other row", async () => {
    const box = machine(agents(QUESTION), CHOICE);
    expect(await codeOf(box.accept(["Postgres"], { text: "please" }))).toBe("option_missing");
    expect(await codeOf(box.accept(["Type something else"], { text: " \n " }))).toBe("usage");
    expect([box.keys(), box.core.sent]).toEqual([[], []]);
  });

  test("a row that does not open gets no text", async () => {
    const box = machine(agents(QUESTION), CHOICE, null);
    expect(await codeOf(box.accept(["Type something else"], { text: "MongoDB" }))).toBe("not_closed");
    expect([box.keys(), box.core.sent]).toEqual([["3"], []]);
  });

  test("the named boxes are left checked, then sent once they are seen so", async () => {
    const box = machine(agents(QUESTION), BOXES, BOXES_READY);
    expect(await codeOf(box.accept(["Lint"]))).toBe("not_closed");
    expect(box.keys()).toEqual(["right", "enter"]);
    const other = machine(agents(QUESTION), BOXES, BOXES_READY);
    expect(await codeOf(other.accept(["Types"]))).toBe("not_closed");
    expect(other.keys()).toEqual(["1", "2", "right"]);
  });
});

test.each([
  ["the app opened for a person", { name: "opened-0a1b", parent: null }],
  ["the app opened from another", { name: "opened-0a1b", parent: "t1" }],
  ["a person started from another, by hc run", { name: null, parent: "t1" }],
  ["nobody is known to have opened", { name: null, parent: null }],
])("a terminal %s takes no accept", async (_, facts) => {
  for (const [status, screen, label] of [
    [CLAUDE_BLOCKED, TRUST, YES],
    [CLAUDE_BLOCKED, BASH, "Yes"],
    [QUESTION, CHOICE, "Postgres"],
  ] as const) {
    const box = machine(agents(status, facts), screen);
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    expect(await codeOf(box.accept([label]))).toBe("person_only");
    expect([box.keys(), box.core.docNames()]).toEqual([[], []]);
  }
});

describe("the prompt it was chosen on", () => {
  test("a terminal without one takes nothing", async () => {
    const box = machine(agents({ app: "claude-code", state: "idle" }), "❯ ");
    expect(await codeOf(box.accept(["Yes"]))).toBe("not_open");
    expect(box.keys()).toEqual([]);
  });

  test("one its program has not spoken of yet is worth another call, not a person", async () => {
    const box = machine({ ...agents(), status: null }, TRUST);
    expect(await codeOf(box.accept([YES]))).toBe("unread");
    expect(box.keys()).toEqual([]);
  });

  test("another one by the time of the keys: nothing is pressed, whatever its rows say", async () => {
    const box = machine(agents(), BASH, null);
    const doc = box.core.doc.bind(box.core);
    // The claim is written between the first look and the second.
    box.core.doc = async (name, on) => {
      box.core.show(agents(), recorded("bash-2lines-no-phone-yet"));
      return doc(name, on);
    };
    expect(await codeOf(box.accept(["Yes"]))).toBe("not_open");
    expect(box.keys()).toEqual([]);
  });

  test("one that stands after the keys is told as such", async () => {
    const box = machine(agents(), BASH, null);
    expect(await codeOf(box.accept(["Yes"]))).toBe("not_closed");
    expect(box.keys()).toEqual(["1"]);
  });

  test("a program that ended, or was removed with its terminal: the caller hears so", async () => {
    const box = machine(agents(), BASH);
    const press = box.core.keys.bind(box.core);
    box.core.keys = async (at, keys) => {
      await press(at, keys);
      box.core.show({ ...agents(), state: "finished", status: null }, "$ ");
    };
    await expect(box.accept(["Yes"])).rejects.toThrow("its program ended");

    const gone = machine(agents(), BASH);
    const get = gone.core.terminal.bind(gone.core);
    gone.core.terminal = async (at) => {
      if (gone.keys().length > 0) throw new HcRpcError({ code: -32_000, message: "no", data: { kind: "not_found" } });
      return get(at);
    };
    expect(await codeOf(gone.accept(["Yes"]))).toBe("not_closed");
  });

  test("two agents at once: one of them presses", async () => {
    const box = machine(agents(), BASH);
    const codes = await Promise.all([codeOf(box.accept(["Yes"])), codeOf(box.accept(["Yes"]))]);
    expect(codes.toSorted()).toEqual(["accepted", "not_open"]);
    expect(box.keys()).toEqual(["1"]);
  });
});

const markOf = (terminal: Terminal, screen: string, labels: readonly string[]): AcceptMark => {
  const approval = markApproval(terminal, screen);
  if (approval === undefined) throw new Error("no prompt");
  return markAccept(approval, labels);
};
const judged = (terminal: Terminal, screen: string, mark: AcceptMark, typed: { keys: string[] } | string) =>
  codeOf(checkAccept(new MemoryApprovalCore(terminal, screen), "t3", mark, typed));

describe("the machine that holds the terminal judges the keys itself", () => {
  test("the option's own keys, for the prompt that was marked", async () => {
    const mark = markOf(agents(), TRUST, [YES]);
    expect(await judged(agents(), TRUST, mark, { keys: ["down"] })).toBe("accepted");
    expect(await judged(agents(), TRUST, mark, { keys: ["enter"] })).toBe("not_open");
    expect(await judged(agents(), TRUST, { ...mark, labels: ["Yes"] }, { keys: ["down"] })).toBe("not_open");
    expect(await judged(agents(), TRUST, { ...mark, prompt: "1000.1.0" }, { keys: ["down"] })).toBe("not_open");
    const later = { ...agents(), status_ms: 2000 };
    expect(await judged(later, TRUST, mark, { keys: ["down"] })).toBe("not_open");
  });

  test("the opener and the screen are its own, whatever the mark says", async () => {
    const mark = markOf(agents(), TRUST, [YES]);
    const persons = agents(CLAUDE_BLOCKED, { name: "opened-0a1b" });
    expect(await judged(persons, TRUST, mark, { keys: ["down"] })).toBe("person_only");
    expect(await judged(agents(), personOnly("sudo-password"), mark, "secret")).toBe("person_only");
  });

  test("text goes only into the open row the mark names", async () => {
    const mark = markOf(agents(QUESTION), CHOICE, ["Type something else"]);
    expect(await judged(agents(QUESTION), CHOICE_OPEN, mark, "MongoDB")).toBe("accepted");
    expect(await judged(agents(QUESTION), CHOICE, mark, "MongoDB")).toBe("not_open");
    expect(await judged(agents(QUESTION), CHOICE_OPEN, mark, "a\nb")).toBe("not_open");
    expect(await judged(agents(QUESTION), CHOICE_OPEN, { ...mark, labels: ["Postgres"] }, "MongoDB")).toBe("not_open");
    expect(await judged(agents(QUESTION), CHOICE_OPEN, { ...mark, asked: "0" }, "MongoDB")).toBe("not_open");
  });

  test("text goes into no other step of the same dialog, though time and turn are the same", async () => {
    const first = recorded("ask-steps-first", "36x23");
    const open = recorded("ask-steps-typed", "36x23");
    const mark = markOf(agents(QUESTION), first, ["Type something else"]);
    expect(await judged(agents(QUESTION), open, mark, "Bun")).toBe("accepted");
    expect(await judged(agents(QUESTION), open.replace("Which Runtime now?", "Which Checks now?"), mark, "Bun")).toBe(
      "not_open",
    );
  });

  test("text goes into Codex's notes, which change the dialog's own text as they open", async () => {
    const codex = agents({ app: "codex", state: "blocked", kind: "question" });
    const mark = markOf(codex, CODEX_QUESTION_SCREEN, ["None of the above"]);
    const notes = await judged(codex, CODEX_NOTES_SCREEN, mark, "MongoDB");
    expect(notes).toBe("accepted");
    expect(await judged({ ...codex, turn: 9 }, CODEX_NOTES_SCREEN, mark, "MongoDB")).toBe("not_open");
  });

  test("boxes are sent only as they were chosen", async () => {
    const mark = markOf(agents(QUESTION), BOXES, ["Lint"]);
    expect(await judged(agents(QUESTION), BOXES_READY, mark, { keys: ["enter"] })).toBe("accepted");
    expect(await judged(agents(QUESTION), BOXES_READY, { ...mark, labels: ["Types"] }, { keys: ["enter"] })).toBe(
      "not_open",
    );
    expect(await judged(agents(QUESTION), BOXES, mark, { keys: ["enter"] })).toBe("not_open");
    const other = BOXES_READY.replace("Which checks should run?", "Which checks should go?");
    expect(await judged(agents(QUESTION), other, mark, { keys: ["enter"] })).toBe("not_open");
  });

  test.each([
    undefined,
    null,
    "Yes",
    {},
    { labels: "Yes", prompt: "1", asked: "2" },
    { labels: [1], prompt: "1", asked: "2" },
    { labels: ["Yes"], prompt: "1" },
  ])("%j is no mark", (value) => {
    expect(acceptMarkOf(value)).toBeUndefined();
  });
});
