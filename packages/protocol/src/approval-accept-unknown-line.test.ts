import { describe, expect, test } from "bun:test";
import { AcceptRefused, checkAccept, markAccept } from "./approval-accept.ts";
import { markApproval } from "./approval-prompt.ts";
import { agents, BASH, CHOICE, machine, QUESTION, recorded } from "./testing/accepting.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";

const HINT = "ctrl+x r to report unwanted prompt";
const NEW = "ctrl+x z to do something new";
const PLAIN = "what this terminal asks cannot be read whole, so a person answers it; nothing was typed";
const naming = (line: string): string =>
  `what this terminal asks cannot be read whole: its last line ${JSON.stringify(line)} is not one Doriterm knows, so a person answers it; nothing was typed`;

const refusalOf = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof AcceptRefused)) throw new Error(`not refused: ${String(error)}`);
  return [error.code, error.message];
};
/** A recorded question with another last line. */
const withLast = (screen: string, line: string): string => screen.trimEnd().replace(/[^\n]*$/, () => ` ${line}`);

describe("a dialog whose last line alone is not known", () => {
  test.each(["bash", "edit", "write"])("%s: the refusal names that line, and nothing is typed", async (what) => {
    const known = recorded(`report-hint-${what}-no-phone-yet`);
    const box = machine(agents(), known.replace(HINT, NEW));
    const refusal = ["person_only", naming(`tab to amend · ${NEW} · esc to cancel`)];
    expect(await refusalOf(box.accept(["Yes"]))).toEqual(refusal);
    expect(box.keys()).toEqual([]);

    // The machine that holds the terminal says the same of keys that come with a mark.
    const approval = markApproval(agents(), known);
    if (approval === undefined) throw new Error("not read");
    const holder = new MemoryApprovalCore(agents(), known.replace(HINT, NEW));
    expect(await refusalOf(checkAccept(holder, "t3", markAccept(approval, ["Yes"]), { keys: ["1"] }))).toEqual(refusal);

    const read = machine(agents(), known);
    await read.accept(["Yes"]);
    expect(read.keys()).toEqual(["1"]);
  });

  test.each(["bash", "edit", "write"])(
    "%s: with the report hint on another key it is answered (#5696)",
    async (what) => {
      const moved = recorded(`report-hint-${what}-no-phone-yet`).replace(HINT, "ctrl+x z to report unwanted prompt");
      expect(moved).toContain("tab to amend · ctrl+x z to report unwanted prompt · esc to cancel");
      const box = machine(agents(), moved);
      await box.accept(["Yes"]);
      expect(box.keys()).toEqual(["1"]);
    },
  );

  test("a quote in it does not close the quotes around it", async () => {
    const line = 'tab to amend · ctrl+x z to say "yes" · esc to cancel';
    expect(await refusalOf(machine(agents(), withLast(BASH, line)).accept(["Yes"]))).toEqual([
      "person_only",
      naming(line),
    ]);
  });

  test("it is cut between two characters, never inside one", async () => {
    const line = `${"🙂".repeat(200)} · esc to cancel`;
    expect(await refusalOf(machine(agents(), withLast(BASH, line)).accept(["Yes"]))).toEqual([
      "person_only",
      naming(`${"🙂".repeat(159)}…`),
    ]);
  });

  test("it is told on one line, without control characters, and cut", async () => {
    const odd = `tab to amend · \u001b[31m  ctrl+x\tz\u0007 to do\u202e it · ${"and on ".repeat(40)}· esc to cancel`;
    const [, message = ""] = await refusalOf(machine(agents(), withLast(BASH, odd)).accept(["Yes"]));
    const line = /its last line "(.*)" is not one/s.exec(message)?.[1] ?? "";
    expect(line).toStartWith("tab to amend · [31m ctrl+x z to do it · and on and on");
    expect(line).toHaveLength(160);
    expect(line).toEndWith("…");
    expect(line).not.toMatch(/\p{C}/u);
  });
});

test.each([
  ["another line below the options", BASH.replace(/\n( tab to amend)/, "\n Something new here\n\n$1"), "Yes"],
  ["an option left out", BASH.replace(/\n {3}3\. Yes[^\n]*/, ""), "Yes"],
  [
    "both an option left out and an unknown last line",
    BASH.replace(/\n {3}3\. Yes[^\n]*/, "").replace("tab to amend", NEW),
    "Yes",
  ],
  ["a last line that offers no cancel", withLast(BASH, "tab to amend · token=abc"), "Yes"],
  ["nothing below its options", BASH.trimEnd().replace(/[^\n]*$/, ""), "Yes"],
])("%s: the refusal shows no line of the screen", async (_, screen, label) => {
  const box = machine(agents(), screen);
  expect(await refusalOf(box.accept([label]))).toEqual(["person_only", PLAIN]);
  expect(box.keys()).toEqual([]);
});

test("a question of another kind, and a program with no reader of its own, are told as before", async () => {
  for (const [terminal, screen] of [
    [agents({ app: "omo", state: "blocked", kind: "permission" }), BASH.replace("tab to amend", NEW)],
    [agents({ app: "codex", state: "blocked", kind: "question" }), "  Something\n\n  esc to cancel"],
  ] as const)
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    expect(await refusalOf(machine(terminal, screen).accept(["Yes"]))).toEqual(["person_only", PLAIN]);
});

test("every other window is accepted as it was", async () => {
  for (const [terminal, screen, label, keys] of [
    [agents(), BASH, "Yes", ["1"]],
    [agents(QUESTION), CHOICE, "SQLite", ["2"]],
  ] as const) {
    const box = machine(terminal, screen);
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    await box.accept([label]);
    expect(box.keys()).toEqual([...keys]);
  }
});
