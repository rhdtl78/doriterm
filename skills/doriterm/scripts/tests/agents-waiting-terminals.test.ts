// dt.agents.waiting / dt.agents.answer on a live terminal whose program said it is blocked (#93).
import { describe, expect, test } from "bun:test";
import { AGENT_KINDS } from "../src/agent-kind.ts";
import { SIGN_IN } from "../src/agents.ts";
import { CHOICE as CLAUDE_ASKS, PERMISSION, SIGN_IN_MENU } from "./support/asked-screens.ts";
import { codeOf, waitingMachine } from "./support/waiting-machine.ts";

const CODEX_ASKS = [
  "  Question 1/1 (1 unanswered)",
  "  Which database should it use?",
  "",
  "  › 1. Postgres",
  "    2. SQLite",
  "",
  "  tab to add notes | enter to submit answer | esc to interrupt",
].join("\n");
const GO = { app: "claude-code", state: "blocked", kind: "question", msg: "Go?" };
const ASKS_CHOICE = { address: "t1", name: "spawned-aa", status: GO, screen: CLAUDE_ASKS };
const ASKS_LEAVE = {
  address: "t1",
  name: "spawned-aa",
  status: { app: "claude-code", state: "blocked", kind: "permission", msg: "approve Bash" },
  screen: PERMISSION,
};

describe("blocked terminals", () => {
  test("a blocked terminal that said question is listed with its own words", async () => {
    using box = waitingMachine([
      { address: "t1", status: { state: "blocked", kind: "question", msg: "Deploy? — yes or no" } },
      { address: "t2", status: { state: "working" } },
    ]);

    const { rows } = await box.api.waiting();

    expect(rows.filter((row) => row.terminal !== undefined)).toEqual([
      expect.objectContaining({ terminal: "t1", why: "question", text: "Deploy? — yes or no" }),
    ]);
  });

  test("a terminal that waits for a sign-in is listed as that, without its words", async () => {
    using box = waitingMachine([
      { address: "t1", status: { state: "blocked", kind: "auth", msg: "enter code 4821" } },
    ]);

    const list = await box.api.waiting();

    expect(list.rows).toContainEqual(
      expect.objectContaining({ terminal: "t1", why: "auth", text: SIGN_IN }),
    );
    expect(JSON.stringify(list)).not.toContain("4821");
  });

  test.each([
    ["the app opened for a person", { name: "opened-aa", parent: "t0" }],
    ["a person started from another, by hc run", { parent: "t0" }],
    ["nobody is known to have opened", {}],
  ])("a terminal %s takes no answer, whatever asked says", async (_, opener) => {
    using box = waitingMachine([{ address: "t1", ...opener, status: GO, screen: CLAUDE_ASKS }]);
    const row = await box.firstTerminal();

    for (const target of ["t1", row, { ...row, opener: "agent" as const, protected: false }])
      for (const options of [{}, { asked: "answer it Postgres" }])
        expect(await codeOf(box.api.answer(target, "Postgres", options))).toBe("person_only");
    expect([box.pressed, box.typed]).toEqual([[], []]);
  });

  test.each([
    ["asks the same again", { status: { ...GO }, statusMs: 2, screen: CLAUDE_ASKS }],
    ["asks another at once", { status: GO, statusMs: 1, screen: PERMISSION }],
  ] as const)("an answer is closed when the program then %s", async (_, then) => {
    using box = waitingMachine([{ ...ASKS_CHOICE, then }]);

    expect(await box.api.answer("t1", "Postgres")).toMatchObject({
      delivered: true,
      closed: true,
      message: "Postgres",
    });
    expect([box.pressed, box.typed]).toEqual([["t1:1"], []]);
  });

  test.each(["t1", "local/t1", "its row"])(
    "an answer to %s reads that terminal alone: no list, and no session record of any machine",
    async (target) => {
      using box = waitingMachine([ASKS_CHOICE]);
      const row = await box.firstTerminal();
      box.called.length = 0;

      await box.api.answer(target === "its row" ? row : target, "Postgres");

      expect(box.pressed).toEqual(["t1:1"]);
      expect(box.called.filter((method) => /^(terminal\.list|machine\.)/.test(method))).toEqual([]);
    },
  );

  test("a program that exits and is removed: the caller hears that it was not seen to close", async () => {
    using box = waitingMachine([{ ...ASKS_CHOICE, then: "gone" }]);

    expect(await codeOf(box.api.answer("t1", "Postgres"))).toBe("not_closed");
    expect(box.pressed).toEqual(["t1:1"]);
  });

  test("a permission takes its option's label, and no other words", async () => {
    using box = waitingMachine([{ ...ASKS_LEAVE }]);

    for (const words of ["yes", "Yes, please", "1", ["Yes", "No"]])
      expect(await codeOf(box.api.answer("t1", words))).toBe("option_missing");
    expect(await codeOf(box.api.answer("t1", "Yes", { comment: "be quick" }))).toBe("usage");
    expect(await codeOf(box.api.answer("t1", { Run: "Yes" }))).toBe("usage");
    expect([box.pressed, box.typed]).toEqual([[], []]);

    expect(await box.api.answer("t1", "Yes")).toMatchObject({ closed: true, target: "t1" });
    expect([box.pressed, box.typed]).toEqual([["t1:1"], []]);
  });

  test.each([
    ["waits for a sign-in", { state: "blocked", kind: "auth", msg: "Go?" }, SIGN_IN_MENU],
    ["shows a sign-in, whatever it says", ASKS_LEAVE.status, SIGN_IN_MENU],
    ["shows a password, whatever it says", ASKS_LEAVE.status, "[sudo] password for someone:"],
    ["names no reason", { app: "claude-code", state: "blocked", msg: "Go?" }, PERMISSION],
    ["shows nothing that can be read", GO, "Go? [Y/n]"],
  ])("a terminal that %s is answered by a person: nothing is typed", async (_, status, screen) => {
    using box = waitingMachine([{ address: "t1", name: "spawned-aa", status, screen }]);
    for (const said of ["Yes", "1", "Claude account with subscription"])
      expect(await codeOf(box.api.answer("t1", said, { asked: "answer it" }))).toBe("person_only");
    expect([box.pressed, box.typed]).toEqual([[], []]);
  });

  test.each(AGENT_KINDS)(
    "a question of %s is answered here just when the app can read its screen",
    async (kind) => {
      const app = kind === "claude" ? "claude-code" : kind;
      const screen = kind === "codex" ? CODEX_ASKS : CLAUDE_ASKS;
      using box = waitingMachine([
        { address: "t1", name: "spawned-aa", status: { ...GO, app }, screen },
      ]);
      const readable = kind === "claude" || kind === "codex";

      const code = await codeOf(box.api.answer("t1", "Postgres"));

      expect(code).toBe(readable ? "resolved" : "person_only");
      expect(box.pressed).toHaveLength(readable ? 1 : 0);
    },
  );

  test("a program that took nothing leaves its question open", async () => {
    using box = waitingMachine([
      { ...ASKS_CHOICE, then: { status: GO, statusMs: 1, screen: CLAUDE_ASKS } },
    ]);

    expect(await codeOf(box.api.answer("t1", "Postgres"))).toBe("not_closed");
  });

  test("a row whose terminal asks something else by now is not answered", async () => {
    using box = waitingMachine([ASKS_CHOICE]);
    const row = await box.firstTerminal();
    box.becomes({ ...ASKS_CHOICE, status: { ...GO, msg: "Delete all of it?" } });

    expect(await codeOf(box.api.answer(row, "Postgres"))).toBe("not_open");
    expect(box.pressed).toEqual([]);
  });

  test("a target nothing waits on is unknown_target", async () => {
    using box = waitingMachine();

    expect(await codeOf(box.api.answer("t9", "yes"))).toBe("unknown_target");
  });
});
