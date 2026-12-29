// A write into a recording (endpoint/terminal-ops-type.ts): a look before each line, and one answer for all of them.
import { describe, expect, test } from "bun:test";
import { TerminalInvokeError } from "../endpoint/pty/frame.ts";
import { frameReply, invokeFailure, recordedRig } from "./support/terminal-ops-fakes.ts";

describe("a recording is typed into only after a look at its terminal", () => {
  test("nothing goes to its recorder while a person is asked there, or once its program ended", async () => {
    const { script, ops, mayType } = recordedRig();
    script.recorders.set("t5", () => frameReply("t5", ""));
    mayType.mockRejectedValueOnce(new TerminalInvokeError("person_only", "a person is asked"));
    expect((await invokeFailure(ops.write_stdin({ handle_id: "t5", data: "yes\n" }))).code).toBe(
      "person_only",
    );
    mayType.mockResolvedValueOnce(false);
    expect(await ops.write_stdin({ handle_id: "t5", data: "yes\n" })).toEqual({
      fellBackTo: "write_stdin",
    });
    expect(script.asked).toEqual([]);
  });

  test("several lines go in one by one, each after a look, and are answered as one write", async () => {
    const { script, ops, mayType } = recordedRig();
    // The first line alone makes the program print.
    script.recorders.set("t5", (request) => {
      const first = request.kind === "write" && request.data === "one\r\n";
      const stdinEffect = { acceptedBytes: 1, observed: first };
      const { result } = frameReply("t5", "out", { stdinEffect });
      const error = { code: "stdin_activity_timeout", message: "nothing seen", result };
      return first ? { ok: true, kind: "write", result } : { ok: false, error };
    });

    const args = { handle_id: "t5", data: "one\r\ntwo\nrest", last_seq: 3, expectActivityMs: 500 };
    const answer = await ops.write_stdin(args);

    expect(script.asked.map(({ request }) => request)).toEqual([
      { kind: "write", data: "one\r\n", expectActivityMs: 250 },
      { kind: "write", data: "two\n", expectActivityMs: 250 },
      { kind: "write", data: "rest", yieldMs: 250, lastSeq: 3, expectActivityMs: 500 },
    ]);
    expect(answer).toMatchObject({
      output: "out",
      stdinEffect: { acceptedBytes: 13, observed: true },
    });
    expect(mayType.mock.calls).toEqual([
      ["t5", undefined],
      ["t5", "1 of 3 lines went in, the rest was not typed"],
      ["t5", "2 of 3 lines went in, the rest was not typed"],
    ]);
  });

  test("lines nothing answers to are one write without an effect", async () => {
    const { script, ops } = recordedRig();
    script.recorders.set("t5", () => {
      const stdinEffect = { acceptedBytes: 2, observed: false };
      const { result } = frameReply("t5", "", { stdinEffect });
      return {
        ok: false,
        error: { code: "stdin_activity_timeout", message: "nothing seen", result },
      };
    });
    const failed = await invokeFailure(
      ops.write_stdin({ handle_id: "t5", data: "a\nb\n", expectActivityMs: 500 }),
    );
    expect(failed.code).toBe("stdin_activity_timeout");
    expect(failed.result?.stdinEffect).toEqual({ acceptedBytes: 4, observed: false });
  });

  test("a program that ends between two lines is not written to again, by any way", async () => {
    const { script, fallback, ops, mayType } = recordedRig();
    script.recorders.set("t5", () => frameReply("t5", ""));
    mayType.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const failed = await invokeFailure(ops.write_stdin({ handle_id: "t5", data: "exit\nmake\n" }));
    expect(failed).toMatchObject({
      code: "stdin_closed",
      message: "the program of t5 ended; 1 of 2 lines went in, the rest was not typed",
    });
    expect(script.asked).toHaveLength(1);
    expect(fallback.calls).toEqual([]);
  });

  test("an empty write only reads, so it needs no look", async () => {
    const { script, ops, mayType } = recordedRig();
    script.recorders.set("t5", () => frameReply("t5", ""));
    await ops.write_stdin({ handle_id: "t5", data: "" });
    expect(script.asked).toHaveLength(1);
    expect(mayType).not.toHaveBeenCalled();
  });
});
