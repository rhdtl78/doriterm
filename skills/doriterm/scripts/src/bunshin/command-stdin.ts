import { DoritermError, hasCode } from "../errors.ts";
import type { Hc } from "../hc/client.ts";
import { NOTHING } from "../shown-terminal.ts";
import type { Guard } from "./command-guard.ts";
import type { Cursor } from "./command-output.ts";
import type { CommandStatus, CommandWriteResult } from "./command-types.ts";
import {
  CapabilityUnavailableError,
  CommandHandleLostError,
  CommandKilledError,
  StdinActivityTimeoutError,
} from "./errors.ts";

const ACTIVITY_MS = { min: 250, max: 10_000 } as const;

/** A failure at a later line: what went in before it must not be typed again. */
const afterSome = (error: unknown, some: string): unknown => {
  if (!(error instanceof DoritermError)) return error;
  const why = error.message.replace(`; ${NOTHING}`, "");
  const hint = "read its screen before you type the rest";
  const next = hasCode(error, "person_only") ? `${error.hint}; then ${hint}` : hint;
  return new DoritermError(error.code, `${why}; ${some} went in before this one`, next, error.kind);
};

export type StdinDeps = {
  readonly hc: Hc;
  readonly handleId: string;
  readonly guard: Guard;
  readonly killed: () => boolean;
  /** Throws once the handle's machine may no longer start a call. */
  readonly refuse: () => void;
  readonly waitSlice: (seconds: number) => Promise<unknown>;
  /** Waits until the program had time to draw what a line did. */
  readonly drawn: () => Promise<void>;
  /** A private cursor at what the terminal shows now. */
  readonly markNow: () => Promise<Cursor>;
  /** Reads past `cursor` and answers it as a status; `running` says the command still runs. */
  readonly readPast: (
    cursor: Cursor,
  ) => Promise<{ readonly status: CommandStatus; readonly running: boolean }>;
};

export const stdinWriter = (deps: StdinDeps) => {
  const target = { terminal: deps.handleId };

  const type = async (data: string): Promise<number> => {
    if (deps.killed()) throw new CommandKilledError(deps.handleId);
    await deps.guard("send to");
    const lines = data.split("\n");
    const rest = lines.pop() ?? "";
    if (rest !== "") {
      throw new CapabilityUnavailableError(
        "write_stdin",
        "hc submits whole lines: end the data with a newline",
      );
    }
    for (const [done, line] of lines.entries()) {
      // A line can make the program ask a person: the look before the next send must see that.
      if (done > 0) await deps.drawn();
      await deps.hc.terminal.send({ ...target, text: line }).catch((error: unknown) => {
        if (hasCode(error, "not_found")) throw new CommandHandleLostError(deps.handleId);
        throw done === 0 ? error : afterSome(error, `${done} of ${lines.length} lines`);
      });
    }
    return Buffer.byteLength(data);
  };

  function write(data: string): Promise<void>;
  function write(
    data: string,
    options: { readonly expectActivityMs: number },
  ): Promise<CommandWriteResult>;
  async function write(
    data: string,
    options?: { readonly expectActivityMs: number },
  ): Promise<void | CommandWriteResult> {
    deps.refuse();
    if (options === undefined) {
      await type(data);
      return;
    }
    const gate = options.expectActivityMs;
    if (
      data === "" ||
      !Number.isInteger(gate) ||
      gate < ACTIVITY_MS.min ||
      gate > ACTIVITY_MS.max
    ) {
      throw new TypeError(
        "stdin activity gate requires nonempty data and expectActivityMs in 250..10000",
      );
    }
    // Only text printed after the input counts as its effect, so the cursor is taken before it.
    const before = await deps.markNow();
    const acceptedBytes = await type(data);
    await deps.waitSlice(gate / 1000);
    const { status, running } = await deps.readPast(before);
    if (status.output === "" && running) throw new StdinActivityTimeoutError(status, acceptedBytes);
    return { status, stdinEffect: { observed: true, acceptedBytes } };
  }

  return write;
};
