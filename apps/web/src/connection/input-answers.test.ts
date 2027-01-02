import { afterAll, afterEach, beforeEach, expect, jest, setSystemTime, test } from "bun:test";
import { HcRpcError } from "@doriface/protocol";
import { HostClock, type Stood } from "./host-clock.ts";
import { InputAnswers } from "./input-answers.ts";
import { endLines, ending } from "../terminal/session-link.test-support.ts";

afterAll(endLines);

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  setSystemTime();
  jest.useRealTimers();
});

const rpcError = (kind: string): HcRpcError => new HcRpcError({ code: -32_000, message: kind, data: { kind } });
const settled = (turns = 6): Promise<void> =>
  turns === 0 ? Promise.resolve() : Promise.resolve().then(() => settled(turns - 1));

const NOT_KNOWN: Stood = { atMostMs: Number.POSITIVE_INFINITY, surely: false };

/** What another machine answers, and its host's clock. */
function rig(stood = NOT_KNOWN) {
  const late: number[] = [];
  const questions: PromiseWithResolvers<unknown>[] = [];
  const news: string[] = [];
  const moved: string[] = [];
  const answers = ending(
    new InputAnswers(
      () => {
        const question = Promise.withResolvers<unknown>();
        questions.push(question);
        return question.promise;
      },
      () => false,
      false,
      {
        movesAgain: (long) => void moved.push(long ? "long" : "short"),
        stoodFor: () => Promise.resolve(stood),
      },
      (what) => news.push(what),
    ),
  );
  return {
    answers,
    questions,
    news,
    moved,
    late,
    key: (nth: number) => answers.wrote(nth, { kind: "key", large: false, last: nth, late: (n) => void late.push(n) }),
    answer: async (nth = questions.length - 1) => {
      questions[nth]?.resolve(null);
      await settled();
    },
    fail: async () => {
      questions.at(-1)?.reject(new Error("lost the line to b during the call"));
      await settled();
    },
  };
}

test("an answer shows that what was written before its question is there, and nothing behind it", async () => {
  const it = rig();
  it.key(3);
  jest.advanceTimersByTime(8);
  it.key(5);
  await it.answer();
  expect([3, 4, 5].map((nth) => it.answers.arrived(nth))).toEqual([true, false, false]);
  jest.advanceTimersByTime(1_000);
  await it.answer();
  expect([it.answers.arrived(5), it.news]).toEqual([true, ["answered", "answered"]]);
});

test("an error that is not about the line is an answer, too: the core got as far as the question", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8);
  it.questions[0]?.reject(rpcError("machine_unknown"));
  await settled();
  jest.advanceTimersByTime(20_000);
  expect([it.answers.arrived(1), it.news]).toEqual([true, ["answered"]]);
});

test("a question that comes back unanswered shows nothing, and says so", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8);
  await it.fail();
  expect([it.answers.arrived(1), it.news]).toEqual([false, ["failed"]]);
});

test("no answer for 10 s is a silence, told each time anew until one comes; an hour asleep is hardly any", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8 + 9_000);
  expect(it.news).toEqual([]);
  jest.advanceTimersByTime(1_000);
  expect([it.news, it.questions.length]).toEqual([["silent"], 2]);
  jest.advanceTimersByTime(5_000);
  setSystemTime(new Date(Date.now() + 3_600_000));
  jest.advanceTimersByTime(2_000);
  expect(it.news).toEqual(["silent"]);
  jest.advanceTimersByTime(3_000);
  expect([it.news, it.questions.length]).toEqual([["silent", "silent"], 3]);
  await it.answer();
  jest.advanceTimersByTime(60_000);
  expect([it.news.slice(0, 3), it.answers.arrived(1)]).toEqual([["silent", "silent", "answered"], true]);
});

test("the browser holds the page back for a minute: the machine is not called silent for it", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8 + 1_000);
  setSystemTime(new Date(Date.now() + 60_000));
  jest.advanceTimersByTime(1_000);
  await it.answer();
  expect(it.news).toEqual(["answered"]);
});

test("a line that answers after it stood still says so, a quick one does not", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8 + 100);
  await it.answer();
  expect(it.moved).toHaveLength(0);
  jest.advanceTimersByTime(2_000);
  it.key(2);
  jest.advanceTimersByTime(8 + 3_000);
  await it.answer();
  expect(it.moved).toEqual(["short"]);
  jest.advanceTimersByTime(2_000);
  it.key(3);
  jest.advanceTimersByTime(8 + 11_000);
  await it.answer();
  expect(it.moved).toEqual(["short", "long"]);
});

test("the browser holds the timers back and goes on drawing: the machine's silence is told all the same", () => {
  const setTimer = globalThis.setTimeout;
  Reflect.set(globalThis, "requestAnimationFrame", (run: () => void) => setTimer(run, 16));
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8);
  Reflect.set(globalThis, "setTimeout", (run: () => void, ms = 0) => setTimer(run, ms + 3_600_000));
  try {
    it.answers.askNow();
    jest.advanceTimersByTime(11_000);
    expect(it.news).toEqual(["silent"]);
  } finally {
    Reflect.set(globalThis, "setTimeout", setTimer);
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  }
});

test("the timers are held back and the line falls silent 300 ms after an answer: the question goes with a drawn frame, and the silence is told", async () => {
  const setTimer = globalThis.setTimeout;
  Reflect.set(globalThis, "requestAnimationFrame", (run: () => void) => setTimer(run, 16));
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(20);
  await it.answer();
  Reflect.set(globalThis, "setTimeout", (run: () => void, ms = 0) => setTimer(run, ms + 3_600_000));
  try {
    jest.advanceTimersByTime(300);
    it.key(2);
    jest.advanceTimersByTime(600);
    expect(it.questions).toHaveLength(1);
    jest.advanceTimersByTime(200);
    expect(it.questions).toHaveLength(2);
    jest.advanceTimersByTime(11_000);
    expect(it.news).toEqual(["answered", "silent"]);
  } finally {
    Reflect.set(globalThis, "setTimeout", setTimer);
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  }
});

for (const [what, stood, told, silentMs = 10_000] of [
  ["does not say how old its keys were", { atMostMs: 100, surely: false }, [1]],
  ["took no old key: this one came before the silence", { atMostMs: 100, surely: false, oldestMs: 40 }, []],
  ["took one that was 9.8 s old: in time", { atMostMs: 100, surely: false, oldestMs: 9_800 }, []],
  ["took one that can have been older than 10 s", { atMostMs: 300, surely: false, oldestMs: 9_800 }, [1]],
  // Only the way back stayed silent: the key came as the host woke, long before the silence was over.
  ["slept for 14 s in a silence of 30 s", { atMostMs: 14_100, surely: true, oldestMs: 40 }, [1], 30_000],
  ["surely slept, but too briefly for a key to be late", { atMostMs: 2_000, surely: true, oldestMs: 40 }, []],
  // Too little for the clock to say so for sure.
  [
    "took one that was 9.4 s old, by a clock that can have stood still for 1.1 s, in a silence of 45 s",
    { atMostMs: 1_150, surely: false, oldestMs: 9_400 },
    [1],
    45_000,
  ],
  ["had a clock that stood still for 5 s", { atMostMs: 5_100, surely: true, oldestMs: 5_000 }, [1]],
] as [string, Stood, readonly number[], number?][])
  test(`a key on a line that stood still for 10 s or more, and its host ${what}`, async () => {
    const it = rig(stood);
    it.key(1);
    jest.advanceTimersByTime(silentMs);
    await it.answer(0);
    expect(it.late).toEqual([...told]);
  });

/** A key stood on the line for 12 s, and its host's clock is asked as the connection ends for good. */
async function endsUnasked(coreAnswered: boolean): Promise<number[]> {
  const late: number[] = [];
  const clock = new HostClock(
    () => new Promise(() => undefined),
    () => undefined,
  );
  clock.ask();
  const questions: (() => void)[] = [];
  const answers = new InputAnswers(
    () => new Promise<void>((resolve) => void questions.push(resolve)),
    () => false,
    false,
    { movesAgain: () => undefined, stoodFor: (since) => clock.stoodFor(since) },
    () => undefined,
    true,
  );
  answers.wrote(1, { kind: "key", large: false, last: 1, late: (nth) => void late.push(nth) });
  jest.advanceTimersByTime(12_000);
  if (coreAnswered) questions[0]?.();
  await settled();
  answers.lineLost();
  answers.hostHas(2);
  clock.end();
  await settled();
  return late;
}

test("the connection ends before it is known what a key's host did with it: only one that the core has can have run late", async () => {
  // The host may have refused it: that it may not have arrived is said by whoever hears of the end (HeldInput.ended).
  expect(await endsUnasked(false)).toEqual([]);
  expect(await endsUnasked(true)).toEqual([1]);
});
