import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endSweeper } from "../end-sweeper.ts";
import { type HcTarget } from "../mesh/hc-machines.ts";
import { settle } from "../mesh/testing/fake-clock.ts";
import { AnsweringCore } from "../testing/answering-core.ts";
import { resumeWatch, type ResumeWatch } from "./resume-watch.ts";

/** The handshake deadline the test core names; the production default is 10 s (HcConnection's own). */
const HANDSHAKE_MS = 2_000;
/** How long `stop` may take when it is not pinned to the handshake deadline. */
const PROMPT_MS = 500;

const CORE: HcTarget = { hc: "hc", handshakeTimeoutMs: HANDSHAKE_MS };
const encoder = new TextEncoder();
/** What `watch` asks the core once it is on, as `restore` and `subscribe` read them. */
const REPLIES: Record<string, object> = {
  "events.subscribe": { channel: 5, seq: 0, terminals: [] },
  "terminal.list": { terminals: [] },
};

/** A watch over `core`, with its scratch state dir; tests remove the dir when done. */
function watched(core: AnsweringCore): { readonly resume: ResumeWatch; readonly dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "resume-watch-stop-"));
  return {
    resume: resumeWatch({
      core: CORE,
      stateDir: dir,
      program: "doriterm-host",
      log: () => undefined,
      link: () => core,
    }),
    dir,
  };
}

/** Collects unhandled rejections while `run` works: a stop-time abort must stay a handled one. */
async function unhandledRejectionsDuring(run: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const onRejection = (reason: unknown): void => {
    seen.push(reason);
  };
  process.on("unhandledRejection", onRejection);
  try {
    await run();
  } finally {
    process.off("unhandledRejection", onRejection);
  }
  return seen;
}

describe("a resume watch that stops while its core connection is under way", () => {
  test("stop ends an unanswered hello promptly instead of waiting out the handshake deadline", async () => {
    const core = new AnsweringCore(undefined);
    const { resume, dir } = watched(core);
    try {
      void resume.ensure();
      await core.helloArrived.promise; // the handshake hangs in flight from here
      const rejections = await unhandledRejectionsDuring(async () => {
        const t0 = performance.now();
        await resume.stop();
        expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
      });
      expect(rejections).toEqual([]);
      expect(core.closed).toBeTrue(); // the child is closed and its exit awaited
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a watch that opened answers its hello, and stop stays prompt after it finished", async () => {
    const core = new AnsweringCore(REPLIES);
    const { resume, dir } = watched(core);
    try {
      await resume.ensure(); // the handshake, subscribe and restore all land
      const t0 = performance.now();
      await resume.stop();
      expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
      expect(core.closed).toBeTrue();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a second stop settles at once", async () => {
    const core = new AnsweringCore(REPLIES);
    const { resume, dir } = watched(core);
    try {
      await resume.ensure();
      await resume.stop();
      const t0 = performance.now();
      await resume.stop();
      expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the end sweeper over the same silent core stops promptly: the harness reads the deadline", async () => {
    const core = new AnsweringCore(undefined);
    const ends = endSweeper(
      CORE,
      () => undefined,
      () => core,
    );
    void ends.ensure();
    await core.helloArrived.promise;
    const t0 = performance.now();
    await ends.stop();
    expect(performance.now() - t0).toBeLessThan(PROMPT_MS);
    expect(core.closed).toBeTrue();
  });
});

const LIVE_TERMINAL = {
  address: "t1",
  labels: {},
  argv: ["sh"],
  cwd: "/tmp",
  state: "live",
  created_ms: 1,
  screen: "",
  cols: 80,
  rows: 24,
  pid: 4242,
};

describe("resumeWatch observe deduplication and stale attach cleanup", () => {
  test("concurrent observe() calls for the same terminal only attach once", async () => {
    const attachGate = Promise.withResolvers<object>();
    const attachArrived = Promise.withResolvers<void>();
    const attaches: unknown[] = [];
    const core = new AnsweringCore({
      ...REPLIES,
      "terminal.get": LIVE_TERMINAL,
      "terminal.attach": (params) => {
        attaches.push(Reflect.get(Object(params), "terminal"));
        attachArrived.resolve();
        return attachGate.promise;
      },
    });
    const dir = mkdtempSync(join(tmpdir(), "resume-watch-dedupe-"));
    const watchedList: string[] = [];
    const firstWatched = Promise.withResolvers<void>();
    const resume = resumeWatch({
      core: CORE,
      stateDir: dir,
      program: "doriterm-host",
      log: () => undefined,
      link: () => core,
      onWatching: (address) => {
        watchedList.push(address);
        firstWatched.resolve();
      },
    });
    try {
      await resume.ensure();
      const run = { address: "t1", token: "a".repeat(32), name: null, env: {} };
      resume.started(run);
      await attachArrived.promise;
      // Trigger a second concurrent observe while the first attach is still in flight.
      resume.started(run);
      await settle();
      expect(attaches).toEqual(["t1"]);

      attachGate.resolve({ channel: 9, terminal: LIVE_TERMINAL });
      await firstWatched.promise;
      await settle();
      expect(watchedList).toEqual(["t1"]);
      expect(core.closedChannels).toEqual([]);
    } finally {
      await resume.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a terminal forgotten while observe attach is in flight closes the stale stream immediately", async () => {
    const attachGate = Promise.withResolvers<object>();
    const attachArrived = Promise.withResolvers<void>();
    const core = new AnsweringCore({
      ...REPLIES,
      "terminal.get": LIVE_TERMINAL,
      "terminal.attach": () => {
        attachArrived.resolve();
        return attachGate.promise;
      },
    });
    const dir = mkdtempSync(join(tmpdir(), "resume-watch-stale-"));
    const watchedList: string[] = [];
    const resume = resumeWatch({
      core: CORE,
      stateDir: dir,
      program: "doriterm-host",
      log: () => undefined,
      link: () => core,
      onWatching: (address) => watchedList.push(address),
    });
    try {
      await resume.ensure();
      resume.started({ address: "t1", token: "a".repeat(32), name: null, env: {} });
      await attachArrived.promise;

      // The terminal is removed before terminal.attach settles.
      core.emitEvent({ seq: 1, terminal: "t1", type: "removed", data: {} });
      await settle();

      attachGate.resolve({ channel: 9, terminal: LIVE_TERMINAL });
      await core.waitChannelClosed(9);
      await settle();
      expect(watchedList).toEqual([]);
      expect(core.closedChannels).toContain(9);
    } finally {
      await resume.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("report queues drain in order and clean up on forget without unhandled rejections", async () => {
    let channel = 9;
    const core = new AnsweringCore({
      ...REPLIES,
      "terminal.get": LIVE_TERMINAL,
      "terminal.attach": () => ({ channel: channel++, terminal: LIVE_TERMINAL }),
    });
    const dir = mkdtempSync(join(tmpdir(), "resume-watch-queues-"));
    const watching = Promise.withResolvers<void>();
    const resume = resumeWatch({
      core: CORE,
      stateDir: dir,
      program: "doriterm-host",
      log: () => undefined,
      link: () => core,
      factsOf: async () => undefined,
      onWatching: () => watching.resolve(),
    });
    try {
      await resume.ensure();
      resume.started({ address: "t1", token: "a".repeat(32), name: null, env: {} });
      await watching.promise;
      // Deliver two OSC 7577 payloads on the stream, then remove the terminal.
      const osc = "\x1b]7577;not-json\x07";
      core.emit(9, encoder.encode(osc + osc));
      await settle();
      core.emitEvent({ seq: 1, terminal: "t1", type: "removed", data: {} });
      await core.waitChannelClosed(9);
      expect(core.closedChannels).toContain(9);
    } finally {
      await resume.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
