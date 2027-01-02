import { describe, expect, test } from "bun:test";
import { checkAccept, markAccept } from "./approval-accept.ts";
import { answerApproval, CLAIM_TTL_MS, readApprovalRecord } from "./approval-answer.ts";
import { approvalClock } from "./approval-clock.ts";
import { probeKey } from "./approval-probe.ts";
import { markApproval } from "./approval-prompt.ts";
import { HcRpcError } from "./jsonrpc.ts";
import { agents, BASH, codeOf, machineOver, pause, recorded, WHO } from "./testing/accepting.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";
import { QueueProgram } from "./testing/queue-program.ts";
import { TrustProgram } from "./testing/trust-program.ts";

/** The same question with no cursor drawn. */
const ALONE = BASH.replace("❯ 1.", "  1.");
const marked = () => {
  const mark = markApproval(agents(), BASH);
  if (mark === undefined) throw new Error("not read");
  return mark;
};
const agent = (program: MemoryApprovalCore) => codeOf(machineOver(program, pause).accept(["Yes"]));
const card = (program: MemoryApprovalCore, client = "p1") =>
  answerApproval(program, marked(), { kind: "option", option: "1" }, { by: "a phone", client }, 1, { pause });
const pressed = (core: MemoryApprovalCore) => core.pressed.map(({ keys }) => keys.join(","));

describe("a question that still stood after its answer can be answered again", () => {
  test.each(["agent", "card"])(
    "by an agent's accept, then by the %s: an arrow is seen to work, then the key goes in",
    async (who) => {
      const program = new QueueProgram();
      program.drops = (nth) => nth === 1;
      expect(await agent(program)).toBe("not_closed");
      expect(await readApprovalRecord(program, marked())).toMatchObject({ outcome: "sent", stood: true });
      if (who === "agent") expect(await agent(program)).toBe("accepted");
      else expect(await card(program)).toEqual({ kind: "sent" });
      expect([program.answers, pressed(program)]).toEqual([
        [["1"], []],
        ["1", "down", "1"],
      ]);
    },
  );

  test("a card's cancel goes the same way", async () => {
    const program = new QueueProgram();
    program.drops = (nth) => nth === 1;
    await agent(program);
    const cancel = await answerApproval(program, marked(), { kind: "cancel" }, { by: "a phone", client: "p1" }, 1, {
      pause,
    });
    expect(cancel).toEqual({ kind: "sent" });
    expect(program.answers[0]).toEqual(["esc"]);
  });

  test("a trust window whose Enter was not taken", async () => {
    const program = new TrustProgram(true);
    program.skips = (nth) => nth === 1;
    expect(await codeOf(machineOver(program, program.pause).accept(["Yes, I trust this folder"]))).toBe("not_closed");
    expect(await codeOf(machineOver(program, program.pause).accept(["Yes, I trust this folder"]))).toBe("accepted");
    expect([program.chosen, pressed(program)]).toEqual([["Yes"], ["enter", "up", "down", "enter"]]);
  });
});

describe("a program that is only slow never gets a second answer", () => {
  test.each(["agent", "card"])(
    "the %s's second one sends an arrow alone, and the next question stays open",
    async (who) => {
      const program = new QueueProgram();
      program.busy = true;
      expect(await agent(program)).toBe("not_closed");
      if (who === "agent") expect(await agent(program)).toBe("not_closed");
      else expect(await card(program)).toMatchObject({ kind: "failed", moved: true });
      expect(pressed(program)).toEqual(["1", "down"]);
      program.wake();
      expect(program.answers).toEqual([["1"], []]);
      expect(await agent(program)).toBe("accepted");
      expect(program.answers).toEqual([["1"], ["1"]]);
    },
  );

  test("however often it is tried, and whoever tries: one arrow in all", async () => {
    const program = new QueueProgram();
    program.busy = true;
    await agent(program);
    for (const client of ["p1", "p2", "p3"])
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      expect(await card(program, client)).toMatchObject({ kind: "failed" });
    program.wake();
    expect([program.answers, pressed(program)]).toEqual([
      [["1"], []],
      ["1", "down"],
    ]);
  });

  test("one who tried and went away leaves it that way: a lapsed claim is taken over with an arrow first", async () => {
    const program = new QueueProgram();
    program.busy = true;
    await agent(program);
    const settle = program.setDoc.bind(program);
    let writes = 0;
    program.setDoc = async (...given) => ((writes += 1) > 1 ? "ok" : settle(...given)); // its outcome is never written
    await card(program);
    program.setDoc = settle;
    let now = 0;
    const clock = approvalClock(() => now);
    const later = () =>
      answerApproval(program, marked(), { kind: "option", option: "1" }, { by: "a laptop", client: "l1" }, 1, {
        pause,
        clock,
      });
    expect(await later()).toMatchObject({ kind: "lost" });
    now = CLAIM_TTL_MS;
    expect(await later()).toMatchObject({ kind: "failed", moved: true });
    program.wake();
    expect(program.answers).toEqual([["1"], []]);
  });
});

const row = (id: string, typed: boolean) => ({ id, label: id, keys: [id], open: [], declines: false, typed });

const recordOf = (program: MemoryApprovalCore) => readApprovalRecord(program, marked());

describe("what the record says", () => {
  test("one whose question went is not marked", async () => {
    const program = new QueueProgram();
    expect(await agent(program)).toBe("accepted");
    expect((await recordOf(program))?.stood).toBeUndefined();
  });

  test("after an arrow that did nothing it is held for a client that does not know the mark, and still marked", async () => {
    const program = new QueueProgram();
    program.busy = true;
    await agent(program);
    await card(program);
    expect(await recordOf(program)).toMatchObject({ client: "p1", outcome: "unknown", stood: true, probed: "1" });
  });

  test("a new key ends the mark: until its question is seen to stand it is held like any other", async () => {
    const program = new QueueProgram();
    program.drops = (nth) => nth !== 2;
    await agent(program);
    expect(await card(program)).toEqual({ kind: "sent" });
    expect(await recordOf(program)).toMatchObject({ client: "p1", outcome: "sent" });
    expect((await recordOf(program))?.stood).toBeUndefined();
    expect(await card(program, "p2")).toMatchObject({ kind: "lost" });
    expect(pressed(program)).toEqual(["1", "down", "1"]);
  });
});

describe("one arrow at a time", () => {
  test("one read after its wait lets the next answer in, with no arrow of its own", async () => {
    const program = new QueueProgram();
    program.drops = (nth) => nth === 1;
    await agent(program);
    program.busy = true;
    expect(await card(program)).toMatchObject({ kind: "failed", moved: true });
    program.wake();
    expect(await card(program, "p2")).toEqual({ kind: "sent" });
    expect([program.answers, pressed(program)]).toEqual([
      [["1"], []],
      ["1", "down", "1"],
    ]);
    expect(await recordOf(program)).not.toHaveProperty("probed");
  });

  test("whoever leaves after the answer that followed an arrow leaves nothing that arrow could prove again", async () => {
    const program = new QueueProgram();
    program.drops = (nth) => nth === 1;
    await agent(program);
    const write = program.setDoc.bind(program);
    const press = program.keys.bind(program);
    program.keys = async (address, keys) => {
      if (keys[0] === "1") {
        program.busy = true;
        program.setDoc = async () => "ok"; // it goes away before its key is written down
      }
      return press(address, keys);
    };
    await card(program);
    program.setDoc = write;
    let now = 0;
    const clock = approvalClock(() => now);
    const next = () =>
      answerApproval(program, marked(), { kind: "option", option: "1" }, { by: "a laptop", client: "l1" }, 1, {
        pause,
        clock,
      });
    await next();
    now = CLAIM_TTL_MS;
    expect(await next()).toMatchObject({ kind: "failed", moved: true });
    program.wake();
    expect(program.answers).toEqual([["1"], []]);
  });

  test("the row is on the record before the arrow goes in, so that one who leaves then leaves no second arrow behind", async () => {
    const program = new QueueProgram();
    program.busy = true;
    await agent(program);
    const press = program.keys.bind(program);
    program.keys = async (address, keys) => {
      expect(await recordOf(program)).toMatchObject({ client: "p1", outcome: "claimed", stood: true, probed: "1" });
      return press(address, keys);
    };
    await card(program);
    expect(pressed(program)).toEqual(["1", "down"]);
  });

  test("a claim that lapses before the arrow: no arrow, and none is noted", async () => {
    const program = new QueueProgram();
    program.busy = true;
    await agent(program);
    let wall = 0;
    let writes = 0;
    const write = program.setDoc.bind(program);
    program.setDoc = async (...given) => {
      if ((writes += 1) === 2) wall = CLAIM_TTL_MS;
      return write(...given);
    };
    const options = { pause, wall: () => wall };
    const result = await answerApproval(program, marked(), { kind: "option", option: "1" }, WHO, 1, options);
    expect(result).toMatchObject({ kind: "failed" });
    expect(pressed(program)).toEqual(["1"]);
    expect(await recordOf(program)).toMatchObject({ outcome: "unknown", stood: true });
    expect(await recordOf(program)).not.toHaveProperty("probed");
  });

  test("an arrow a host does not let in is not noted: the next answer may send it", async () => {
    const program = new QueueProgram();
    program.drops = (nth) => nth === 1;
    await agent(program);
    const press = program.keys.bind(program);
    program.keys = async () => {
      throw new HcRpcError({ code: -32_000, message: "no", data: { kind: "person_only", pressed: 0 } });
    };
    expect(await card(program)).toMatchObject({ kind: "failed" });
    expect(await recordOf(program)).toMatchObject({ outcome: "unknown", stood: true });
    expect(await recordOf(program)).not.toHaveProperty("probed");
    program.keys = press;
    expect(await card(program, "p2")).toEqual({ kind: "sent" });
  });
});

describe("while the arrow is looked for", () => {
  test.each([1, 2, 4, 6])("the program wakes at look %d: its next question gets no answer", async (look) => {
    for (const isAgent of [true, false]) {
      const program = new QueueProgram();
      program.busy = true;
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await agent(program);
      let looks = 0;
      const wakes = async () => {
        if ((looks += 1) === look) program.wake();
      };
      const again = isAgent
        ? codeOf(machineOver(program, wakes).accept(["Yes"]))
        : answerApproval(program, marked(), { kind: "option", option: "1" }, WHO, 1, { pause: wakes });
      // oxlint-disable-next-line no-await-in-loop -- as above
      const result = await again;
      expect(result).toEqual(isAgent ? "not_closed" : expect.objectContaining({ kind: "failed", moved: true }));
      expect([program.answers, pressed(program)]).toEqual([
        [["1"], []],
        ["1", "down"],
      ]);
    }
  });

  test("the claim lapses: no key", async () => {
    const program = new QueueProgram();
    program.drops = (nth) => nth === 1;
    await agent(program);
    let wall = 0;
    const lapses = async () => void (wall += CLAIM_TTL_MS);
    const options = { pause: lapses, wall: () => wall };
    const result = await answerApproval(program, marked(), { kind: "option", option: "1" }, WHO, 1, options);
    expect(result).toMatchObject({ kind: "failed", moved: true });
    expect(pressed(program)).toEqual(["1", "down"]);
  });
});

describe("where nothing can show that the first key was read, the question stays held", () => {
  test("two answers at once: one of them tries", async () => {
    const program = new QueueProgram();
    program.drops = (nth) => nth === 1;
    await agent(program);
    const results = await Promise.all([card(program, "p1"), card(program, "p2")]);
    expect(results.map(({ kind }) => kind).toSorted()).toEqual(["lost", "sent"]);
    expect(program.answers).toEqual([["1"], []]);
  });

  test("the arrow never goes to a row that takes typed text, and there is none without a cursor", () => {
    const { cursor: _, ...prompt } = marked().prompt;
    const key = (cursor: string | undefined, ...typed: boolean[]) =>
      probeKey({
        ...prompt,
        options: typed.map((each, at) => row(String(at + 1), each)),
        ...(cursor === undefined ? {} : { cursor }),
      });
    expect(key("1", false, false)).toBe("down");
    expect(key("2", false, false)).toBe("up");
    expect(key("2", false, false, true)).toBe("up");
    expect(key("1", false, true)).toBeUndefined();
    expect(key("1", false)).toBeUndefined();
    expect(key(undefined, false, false)).toBeUndefined();
    expect(probeKey({ ...marked().prompt, typing: true })).toBeUndefined();
  });

  test("without an arrow to send, a person is told to answer in the terminal, and nothing goes in", async () => {
    const program = new MemoryApprovalCore(agents(), ALONE);
    expect(await agent(program)).toBe("not_closed");
    expect(await agent(program)).toBe("person_only");
    expect(pressed(program)).toEqual(["1"]);
  });

  test("an answer whose press failed is held as before", async () => {
    const program = new QueueProgram();
    program.failNext("keys");
    expect(await card(program)).toMatchObject({ kind: "unknown" });
    expect(await card(program, "p2")).toMatchObject({ kind: "lost" });
    expect(await agent(program)).toBe("not_open");
    expect(program.answers).toEqual([[], []]);
  });
});

test("the machine that holds the terminal lets that one arrow in, on the marked question alone", async () => {
  const mark = markAccept(marked(), ["Yes"]);
  const judged = (screen: string, ...keys: string[]) =>
    codeOf(checkAccept(new MemoryApprovalCore(agents(), screen), "t3", mark, { keys }));
  expect(await judged(BASH, "down")).toBe("accepted");
  for (const keys of [["up"], ["down", "down"], ["down", "1"], ["enter"]])
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    expect(await judged(BASH, ...keys)).toBe("not_open");
  expect(await judged(recorded("bash-2lines-no-phone-yet"), "down")).toBe("not_open");
});
