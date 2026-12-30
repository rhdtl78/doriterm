// The executor types into terminals of its machine's core too: it looks first, as the SDK's own calls do.
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import type { Clock } from "../endpoint/clock.ts";
import { localHandlers } from "../endpoint/handlers.ts";
import { ptyPaths, resolveRoots } from "../endpoint/pty/paths.ts";
import { SOCKETS_ENV } from "../src/bunshin/wire.ts";
import { parseJson, rawOf, text, type Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import {
  blocked,
  CHOICE,
  CODEX_KEY,
  idle,
  OWN_WORDS,
  PASTE_CODE,
  PERMISSION,
  SIGN_IN_MENU,
} from "./support/asked-screens.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { frameReply } from "./support/terminal-ops-fakes.ts";
import { onCleanUp, scratchDir, socketDir } from "./support/scratch.ts";
import { codeOf } from "./support/waiting-machine.ts";

const SIGN_IN = "  Login\n\n  Paste code here if prompted\n";

/** The executor on a core with one terminal, whose program says it is idle whatever stands on its screen. */
const executorOn = (drawn: string | undefined | ((wentIn: number) => string), row: Raw = {}) => {
  let wentIn = 0;
  const typed: string[] = [];
  const rpc: Rpc = async (method, params = {}) => {
    if (method === "terminal.send" || method === "terminal.keys") {
      typed.push(text(params, "text") ?? method);
      wentIn += 1;
      return { started: true, turn: 1 };
    }
    const screen = typeof drawn === "function" ? drawn(wentIn) : drawn;
    if (method === "terminal.read")
      return screen === undefined ? {} : { text: screen, complete: true, how: "screen" };
    if (method === "doc.get") return { value: null, version: 0 };
    return terminalRow(text(params, "terminal") ?? "", {
      status: { app: "claude-code", state: "idle" },
      argv: ["claude"],
      ...row,
    });
  };
  // The wait for a program to draw is over at once; the recorder's own limit never comes.
  const clock: Clock = {
    now: () => 0,
    after: (ms, fire) => {
      if (ms < 1_000) queueMicrotask(fire);
      return () => {};
    },
  };
  const env = { XDG_STATE_HOME: scratchDir(), [SOCKETS_ENV]: socketDir() };
  const handlers = localHandlers({
    env,
    rpcOf: () => rpc,
    now: clock.now,
    recorder: { bun: "bun", main: "main.ts", clock },
  });
  const write = (handle_id: string, data: string): Promise<unknown> =>
    Promise.resolve(handlers.get("write_stdin")?.({ handle_id, data }));
  /** A recorder that takes what is written to `session`, as for a program the executor started. */
  const record = (session: string): string[] => {
    const paths = ptyPaths(resolveRoots(env), session);
    mkdirSync(paths.socketsDir, { recursive: true });
    const taken: string[] = [];
    const listener = Bun.listen({
      unix: paths.socket,
      socket: {
        data: (socket, chunk) => {
          taken.push(new TextDecoder().decode(chunk));
          wentIn += 1;
          socket.write(`${JSON.stringify(frameReply(session, ""))}\n`);
        },
      },
    });
    onCleanUp(() => listener.stop(true));
    return taken;
  };
  return { typed, write, record };
};

describe("write_stdin on the executor", () => {
  // The first may be a recording of the executor's own, the second cannot be one.
  test.each(["t3", "box/t3"])(
    "types nothing into %s while a person is asked there",
    async (handle) => {
      const { typed, write } = executorOn(SIGN_IN);
      expect(await codeOf(write(handle, "123456\n"))).toBe("person_only");
      expect(typed).toEqual([]);
    },
  );

  test.each(["t3", "box/t3"])(
    "types nothing into %s when its screen does not come",
    async (handle) => {
      const { typed, write } = executorOn(undefined);
      expect(await codeOf(write(handle, "yes\n"))).toBe("screen_unread");
      expect(typed).toEqual([]);
    },
  );

  test.each<[string, Raw, string]>([
    ["a permission", blocked("claude-code", "permission"), PERMISSION],
    ["a permission called a question", blocked("claude-code", "question"), PERMISSION],
    ["a permission, idle", idle("claude-code"), PERMISSION],
    ["a question of a program no reader knows", blocked("other", "question"), "Continue? [Y/n]"],
    ["Claude's sign-in menu, idle", idle("claude-code"), SIGN_IN_MENU],
    ["Claude's place for a code, idle", idle("claude-code"), PASTE_CODE],
    ["Codex's place for a key, idle", idle("codex"), CODEX_KEY],
    ["own words in the answer", blocked("claude-code", "question"), OWN_WORDS],
    ["a whole question to choose from", blocked("claude-code", "question"), CHOICE],
  ])("a program the executor started gets nothing at %s", async (_, status, screen) => {
    const { record, write } = executorOn(screen, { status });
    const taken = record("t3");
    expect(await codeOf(write("t3", "yes\n"))).toBe("person_only");
    expect(taken).toEqual([]);
  });

  test.each<[string, Raw, string]>([["a prompt", idle("claude-code"), "~/work $ "]])(
    "a program the executor started is typed into at %s",
    async (_, status, screen) => {
      const { record, write } = executorOn(screen, { status });
      const taken = record("t3");
      await write("t3", "yes\n");
      expect(taken.join("")).toContain("yes");
    },
  );

  test.each(["a program the executor started", "another terminal"])(
    "%s gets no further line once one made it ask a person",
    async (which) => {
      const { typed, record, write } = executorOn((lines) => (lines === 0 ? "~/work $ " : SIGN_IN));
      const recorded = which === "another terminal" ? undefined : record("t3");
      const failed = await write("t3", "login\nyes\n123456\n").catch((error: unknown) => error);
      expect(failed).toMatchObject({
        code: "person_only",
        message: expect.stringContaining("1 of 3 lines went in"),
      });
      const wrote = recorded?.map((line) => text(rawOf(parseJson(line)), "data")) ?? typed;
      expect(wrote).toEqual([recorded === undefined ? "login" : "login\n"]);
    },
  );

  test("a program the executor started gets nothing once it ended", async () => {
    const ended = executorOn("~/work $ ", { state: "finished" });
    const late = ended.record("t3");
    await ended.write("t3", "make\n");
    expect(late).toEqual([]);
  });

  test("types where nobody is asked, and answers an empty write without a look", async () => {
    const { typed, write } = executorOn("~/work $ ");
    await write("t3", "make\n");
    expect(typed).toEqual(["make"]);

    const asked = executorOn(SIGN_IN);
    await asked.write("t3", "");
    expect(asked.typed).toEqual([]);
  });
});
