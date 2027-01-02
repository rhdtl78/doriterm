import { describe, expect, test } from "bun:test";
import { AcceptRefused, checkAccept, markAccept } from "./approval-accept.ts";
import { answerApproval, CLAIM_TTL_MS, readApprovalRecord } from "./approval-answer.ts";
import { markApproval } from "./approval-prompt.ts";
import { HcRpcError } from "./jsonrpc.ts";
import { agents, BASH, codeOf, machineOver, TRUST, WHO, YES } from "./testing/accepting.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";
import { CODEX_BLOCKED } from "./testing/approval-terminal.ts";
import { TRUST_ON_YES, TrustProgram } from "./testing/trust-program.ts";

const NO = "No, exit";
const pressed = (core: MemoryApprovalCore) => core.pressed.map(({ keys }) => keys.join(","));
const accepts = (program: TrustProgram, label = YES) => codeOf(machineOver(program, program.pause).accept([label]));
const marked = () => {
  const mark = markApproval(agents(), TRUST);
  if (mark === undefined) throw new Error("not read");
  return mark;
};

describe("a row only the cursor reaches is chosen once the cursor is seen on it", () => {
  test.each([
    ["Yes, from the row above", false, YES, "Yes", ["down", "enter"]],
    ["No, with its own key", true, NO, "No", ["esc"]],
    ["No, with its own key where the cursor stands on it", false, NO, "No", ["esc"]],
    ["the row it stands on", true, YES, "Yes", ["enter"]],
  ])("%s", async (_, isOnYes, label, row, keys) => {
    const program = new TrustProgram(isOnYes);
    expect(await accepts(program, label)).toBe("accepted");
    expect([program.chosen, pressed(program)]).toEqual([[row], keys]);
  });

  test.each([
    ["the first key", false, YES, 1, "Yes", ["down", "down", "enter"]],
    ["the first three", false, YES, 3, "Yes", ["down", "down", "down", "down", "enter"]],
    ["the first key, with No to choose and the cursor on Yes", true, NO, 1, "No", ["esc", "esc"]],
    ["the first two, with No to choose and the cursor on it", false, NO, 2, "No", ["esc", "esc", "esc"]],
  ])("a program that takes no keys at first gets %s again", async (_, isOnYes, label, skipped, row, keys) => {
    const program = new TrustProgram(isOnYes);
    program.skips = (nth) => nth <= skipped;
    expect(await accepts(program, label)).toBe("accepted");
    expect([program.chosen, pressed(program)]).toEqual([[row], keys]);
  });

  test.each([1, 5, 6, 12])(
    "answered as it appears, by an agent and a person, where no keys are taken for %d looks after drawing",
    async (looks) => {
      for (const [isOnYes, label, option, row] of [
        [false, YES, "2", "Yes"],
        [true, NO, "1", "No"],
      ] as const)
        for (const isAgent of [true, false]) {
          const program = new TrustProgram(isOnYes);
          program.settles = looks;
          // oxlint-disable-next-line no-await-in-loop -- one after the other
          const result = isAgent ? await accepts(program, label) : await answer(program, undefined, option);
          expect(result).toEqual(isAgent ? "accepted" : { kind: "sent" });
          expect(program.chosen).toEqual([row]);
        }
    },
  );

  test.each([
    ["at once", [50]],
    ["a little later", [150]],
    ["late", [1000]],
    ["twice", [150, 700]],
    ["twice, the second time late", [150, 1100]],
  ])(
    "a window drawn again %s, with the cursor put back: the arrow goes in again, for an agent and a person",
    async (_, times) => {
      for (const isAgent of [true, false]) {
        const program = new TrustProgram();
        program.redraws = times.map((ms) => [ms, false]);
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        const result = isAgent ? await accepts(program) : await answer(program);
        expect(result).toEqual(isAgent ? "accepted" : { kind: "sent" });
        expect([program.chosen, pressed(program)]).toEqual([["Yes"], ["down", ...times.map(() => "down"), "enter"]]);
      }
    },
  );

  test("a window that is drawn again and again: no Enter, for an agent and a person", async () => {
    for (const isAgent of [true, false]) {
      const program = new TrustProgram();
      program.redraws = Array.from({ length: 200 }, (_, at) => [at * 50, false]);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const result = isAgent ? await accepts(program) : await answer(program);
      expect(result).toEqual(isAgent ? "not_closed" : expect.objectContaining({ kind: "failed", moved: true }));
      expect([program.chosen, new Set(pressed(program))]).toEqual([[], new Set(["down"])]);
    }
  });

  test("a window that is not whole for a look: the cursor has to stay again before Enter", async () => {
    const program = new TrustProgram();
    let looksWhole = 0;
    program.onPause = (nth) => {
      if (nth === 3) program.show(agents(), TRUST_ON_YES.slice(0, 300));
      if (nth === 4) program.show(agents(), TRUST_ON_YES);
      looksWhole = nth > 3 && pressed(program).at(-1) !== "enter" ? looksWhole + 1 : looksWhole;
    };
    expect(await accepts(program)).toBe("accepted");
    expect([program.chosen, pressed(program)]).toEqual([["Yes"], ["down", "enter"]]);
    expect(looksWhole).toBeGreaterThan(5);
  });

  test("the row the cursor stands on already has to keep it as well", async () => {
    const program = new TrustProgram(true);
    program.redraws = [[150, false]];
    expect(await accepts(program)).toBe("accepted");
    expect([program.chosen, pressed(program)]).toEqual([["Yes"], ["down", "enter"]]);
  });

  test.each([1, 4, 5, 6, 7])("one that takes its keys up %d looks late, in a list that wraps", async (late) => {
    const program = new TrustProgram();
    program.late = late;
    program.wraps = true;
    expect(await accepts(program)).toBe("accepted");
    expect(program.chosen).toEqual(["Yes"]);
  });
});

describe("without the cursor seen on the row, Enter does not go in, and the caller hears so", () => {
  test("a program that takes no key: refused after a few tries, and it may be answered again", async () => {
    const program = new TrustProgram();
    program.skips = () => true;
    const refused = machineOver(program, program.pause).accept([YES]);
    await expect(refused).rejects.toThrow(
      `"${YES}" was not chosen, though keys went in: the cursor was not seen to stay on the row`,
    );
    await expect(refused).rejects.toMatchObject({ code: "not_closed" });
    expect([program.chosen, pressed(program)]).toEqual([[], ["down", "down", "down", "down"]]);
    program.skips = () => false;
    expect(await accepts(program)).toBe("accepted");
    expect(program.chosen).toEqual(["Yes"]);
  });

  test("Yes is to be chosen and the cursor stays on No: no Enter, for an agent and a person", async () => {
    for (const isAgent of [true, false]) {
      const program = new TrustProgram();
      program.skips = (nth) => nth <= 4;
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const result = isAgent ? await accepts(program) : await answer(program);
      expect(result).toEqual(isAgent ? "not_closed" : expect.objectContaining({ kind: "failed", moved: true }));
      expect([program.chosen, pressed(program)]).toEqual([[], ["down", "down", "down", "down"]]);
    }
  });

  test("Enter goes in once on a row after which the program goes on, however late it takes it", async () => {
    for (const isAgent of [true, false]) {
      const program = new TrustProgram(true);
      program.skips = () => true;
      program.onPause = (nth) =>
        nth === 12 &&
        program.show({ ...agents(), status_ms: 5000 }, TRUST.replace("/tmp/work/project", "/tmp/work/next"));
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const result = isAgent ? await accepts(program) : await answer(program);
      expect(result).toEqual(isAgent ? "accepted" : { kind: "sent" });
      expect(pressed(program)).toEqual(["enter"]);
    }
  });

  test.each([
    [YES, true, ["enter"]],
    [NO, false, ["esc", "esc", "esc", "esc"]],
    [NO, true, ["esc", "esc", "esc", "esc"]],
  ])("a program that does not take the key that chooses %s: the caller hears so", async (label, isOnYes, keys) => {
    const program = new TrustProgram(isOnYes);
    program.skips = () => true;
    expect(await accepts(program, label)).toBe("not_closed");
    expect([program.chosen, pressed(program)]).toEqual([[], keys]);
  });

  test.each([
    ["the window went", "$ "],
    ["another question stands there", BASH],
    ["the same question for another folder", TRUST_ON_YES.replace("/tmp/work/project", "/tmp/work/other")],
    ["the same for another folder, its cursor on No", TRUST.replace("/tmp/work/project", "/tmp/work/other")],
  ])("%s between the arrow and Enter, for an agent and a person", async (_, screen) => {
    for (const answers of [accepts, answer]) {
      const program = new TrustProgram();
      program.onPause = (nth) => nth === 1 && program.show(agents(), screen);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const result = await answers(program);
      expect(result).toEqual(answers === accepts ? "not_closed" : expect.objectContaining({ kind: "failed" }));
      expect(pressed(program)).toEqual(["down"]);
    }
  });

  test.each([1, 2, 5, 6, 8, 10])(
    "the cursor leaves the row %d looks after Enter: no further Enter, for an agent and a person",
    async (looks) => {
      for (const isAgent of [true, false]) {
        const program = new TrustProgram(true);
        program.skips = () => true;
        let since = 0;
        program.onPause = () => {
          since += pressed(program).length > 0 ? 1 : 0;
          if (since === looks) program.show(agents(), TRUST);
        };
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        const result = isAgent ? await accepts(program) : await answer(program);
        expect(result).toEqual(isAgent ? "not_closed" : expect.objectContaining({ kind: "unknown" }));
        expect(pressed(program)).toEqual(["enter"]);
      }
    },
  );

  test("a program that ends some looks after the key for No: answered, and no further key", async () => {
    const program = new TrustProgram(true);
    program.skips = () => true;
    program.onPause = (nth) => nth === 4 && program.show({ ...agents(), state: "finished", status: null }, "");
    expect(await accepts(program, NO)).toBe("accepted");
    expect(pressed(program)).toEqual(["esc"]);
  });
});

const answer = (program: TrustProgram, wall?: () => number, option = "2") =>
  answerApproval(program, marked(), { kind: "option", option }, WHO, 1, {
    pause: program.pause,
    ...(wall === undefined ? {} : { wall }),
  });

describe("a person's answer goes the same way", () => {
  test("a key goes in again, and the answer is told as sent once what follows is seen", async () => {
    const program = new TrustProgram();
    program.skips = (nth) => nth === 1;
    expect(await answer(program)).toEqual({ kind: "sent" });
    expect(program.chosen).toEqual(["Yes"]);
    expect(await readApprovalRecord(program, marked())).toMatchObject({ outcome: "sent" });
  });

  test("a program that takes no key leaves the prompt free for the next answer", async () => {
    const program = new TrustProgram();
    program.skips = () => true;
    expect(await answer(program)).toMatchObject({ kind: "failed", moved: true });
    expect(await readApprovalRecord(program, marked())).toMatchObject({ outcome: "failed" });
  });

  test.each([
    ["while the cursor moves: no Enter", "2", ["down"], { kind: "failed", moved: true }],
    ["after the key for No: no second one", "1", ["esc"], { kind: "unknown" }],
  ])("a claim that lapses %s", async (_, option, keys, result) => {
    const program = new TrustProgram();
    program.skips = () => option === "1";
    let wall = 0;
    program.onPause = () => void (wall += pressed(program).length > 0 ? CLAIM_TTL_MS : 0);
    expect(await answer(program, () => wall, option)).toMatchObject(result);
    expect(pressed(program)).toEqual(keys);
  });

  test("after an Enter not seen to be taken the next answer sends an arrow first; after arrows alone it does not", async () => {
    for (const [isOnYes, outcome, stood, next] of [
      [true, "unknown", true, ["up", "down", "enter"]],
      [false, "failed", undefined, ["down", "enter"]],
    ] as const) {
      const program = new TrustProgram(isOnYes);
      program.skips = () => true;
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      expect(await answer(program)).toMatchObject({ kind: outcome });
      // oxlint-disable-next-line no-await-in-loop -- as above
      const record = await readApprovalRecord(program, marked());
      expect([record?.outcome, record?.stood]).toEqual([outcome, stood]);
      program.skips = () => false;
      const before = pressed(program).length;
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await answer(program)).toEqual({ kind: "sent" });
      expect(pressed(program).slice(before)).toEqual([...next]);
    }
  });

  test("a key for No that is not let in after one that was: the prompt stays held", async () => {
    const program = new TrustProgram();
    program.skips = () => true;
    const press = program.keys.bind(program);
    program.keys = async (address, keys) => {
      if (pressed(program).length > 0)
        throw new HcRpcError({ code: -32_000, message: "no", data: { kind: "person_only", pressed: 0 } });
      return press(address, keys);
    };
    expect(await answer(program, undefined, "1")).toMatchObject({ kind: "unknown" });
    expect(await readApprovalRecord(program, marked())).toMatchObject({ outcome: "unknown" });
  });

  test.each(["1", "2"])("a terminal that cannot be read after row %s: unknown", async (option) => {
    const program = new TrustProgram(option === "2");
    const get = program.terminal.bind(program);
    program.terminal = async (address) => {
      if (program.chosen.length > 0)
        throw new HcRpcError({ code: -32_000, message: "no", data: { kind: "unavailable" } });
      return get(address);
    };
    expect(await answer(program, undefined, option)).toMatchObject({ kind: "unknown" });
  });
});

describe("what follows has to fit the row", () => {
  test("Yes is to be chosen, and the cursor is put back on No as Enter arrives: not told as answered, and no further Enter", async () => {
    for (const isAgent of [true, false]) {
      const program = new TrustProgram();
      program.atEnter = false;
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const result = isAgent ? await accepts(program) : await answer(program);
      expect(result).toEqual(isAgent ? "not_closed" : expect.objectContaining({ kind: "unknown" }));
      expect([program.chosen, pressed(program)]).toEqual([["No"], ["down", "enter"]]);
    }
  });

  const IDLE = { status: { app: "claude-code", state: "idle" } } as const;
  const NEXT = { status: { app: "claude-code", state: "blocked", kind: "permission" } } as const;
  const QUIET = { status: null } as const;
  const ENDED = { state: "finished", status: null } as const;
  const SAID = "Claude Code didn't start because this folder isn't trusted.\n$ ";
  test.each([
    ["Yes: its own screen", YES, IDLE, "Claude Code\n❯ ", "accepted"],
    ["Yes: its next question", YES, NEXT, BASH, "accepted"],
    ["Yes: it says it rests, with nothing drawn", YES, IDLE, "  \n", "not_closed"],
    ["Yes: it says nothing more", YES, QUIET, "$ ", "not_closed"],
    ["Yes: another program speaks", YES, { status: { app: "codex", state: "idle" } }, "❯ ", "not_closed"],
    ["Yes: it says what it said before", YES, { ...IDLE, status_ms: marked().statusMs }, "❯ ", "not_closed"],
    ["Yes: it ended", YES, ENDED, SAID, "not_closed"],
    ["Yes: it ended after a last word", YES, { ...IDLE, state: "finished" }, "❯ ", "not_closed"],
    ["Yes: it ended in a shell", YES, QUIET, SAID, "not_closed"],
    ["No: it ended", NO, ENDED, SAID, "accepted"],
    ["No: it ended in a shell", NO, QUIET, SAID, "accepted"],
    ["No: it goes on", NO, IDLE, "Claude Code\n❯ ", "not_closed"],
    ["No: it goes on under an older closing sentence", NO, IDLE, SAID, "not_closed"],
    ["No: it says nothing more", NO, QUIET, "$ ", "not_closed"],
  ] as const)("%s", async (_, label, facts, screen, code) => {
    const program = new TrustProgram();
    const follow = program.follow.bind(program);
    program.follow = () => follow(facts, screen);
    expect(await accepts(program, label)).toBe(code);
    expect(program.chosen).toEqual([label === YES ? "Yes" : "No"]);
  });

  test.each([
    [YES, "not_closed"],
    [NO, "accepted"],
  ])("%s, and the terminal is removed with its program", async (label, code) => {
    const program = new TrustProgram();
    const get = program.terminal.bind(program);
    program.terminal = async (address) => {
      if (program.chosen.length > 0)
        throw new HcRpcError({ code: -32_000, message: "no", data: { kind: "not_found" } });
      return get(address);
    };
    expect(await accepts(program, label)).toBe(code);
  });
});

const judgedFor = async (label: string, screen: string, ...keys: string[]) => {
  const mark = markAccept(marked(), [label]);
  const error = await checkAccept(new MemoryApprovalCore(agents(), screen), "t3", mark, { keys }).catch(
    (reason: unknown) => reason,
  );
  return error instanceof AcceptRefused ? error.code : error;
};

test("the machine that holds the terminal lets each step in by where the cursor stands then", async () => {
  expect(await judgedFor(YES, TRUST, "down")).toBeUndefined();
  expect(await judgedFor(YES, TRUST_ON_YES, "enter")).toBeUndefined();
  for (const [screen, ...keys] of [
    [TRUST, "enter"],
    [TRUST, "down", "enter"],
    [TRUST, "up"],
    [TRUST_ON_YES, "down"],
    [TRUST_ON_YES, "up", "enter"],
  ] as const)
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    expect(await judgedFor(YES, screen, ...keys)).toBe("not_open");
});

test.each([
  ["No", TRUST],
  ["Yes", TRUST_ON_YES],
])(
  "the machine that holds the terminal lets in the key for No with the cursor on %s, and no other",
  async (_, screen) => {
    const steps = [["esc"], ["enter"], ["up", "enter"], ["down", "enter"], ["up", "up"]];
    expect(await Promise.all(steps.map((keys) => judgedFor(NO, screen, ...keys)))).toEqual([
      undefined,
      "not_open",
      "not_open",
      "not_open",
      "not_open",
    ]);
    // The arrow alone, to the row beside the cursor, chooses nothing (approval-probe.ts).
    const arrows = await Promise.all([judgedFor(NO, screen, "down"), judgedFor(NO, screen, "up")]);
    expect(arrows).toEqual(screen === TRUST ? [undefined, "not_open"] : ["not_open", undefined]);
  },
);

const codexScreen = (cursor: number) =>
  [
    "• Calling deployments.deploy({})",
    "",
    "",
    "  deployments needs your approval.",
    "",
    "  Server: deployments",
    "",
    "  Approve deploying the reviewed release?",
    "",
    "",
    ...["Yes, provide the requested info (y)", "No, but continue without it", "Cancel this request (esc)"].map(
      (row, at) => `${at === cursor ? "›" : " "} ${at + 1}. ${row}`,
    ),
    "",
    "  Press enter to confirm or esc to cancel",
  ].join("\n");

test("a row that no key chooses is refused before any key goes in, for an agent and a person", async () => {
  const terminal = agents(CODEX_BLOCKED);
  const core = new MemoryApprovalCore(terminal, codexScreen(0));
  const mark = markApproval(terminal, codexScreen(0));
  if (mark === undefined) throw new Error("not read");
  await expect(machineOver(core).accept(["No, but continue without it"])).rejects.toMatchObject({
    code: "person_only",
  });
  expect(await answerApproval(core, mark, { kind: "option", option: "2" }, WHO, 1)).toMatchObject({ kind: "failed" });
  expect(pressed(core)).toEqual([]);
});
