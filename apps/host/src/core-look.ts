import type { HcConnection } from "@doriface/client";
import { type AcceptMark, checkAccept } from "@doriface/protocol";
import { type ChildByteLink, type HcTarget, openOnCore, spawnHcLink } from "./mesh/hc-machines.ts";
import { asksPerson, lookOver } from "./person-only.ts";

/** A core that has not shown its terminal by then lets nothing in: the line behind waits for this answer. */
export const LOOK_TIMEOUT_MS = 2_000;

export interface CoreLook {
  /** Whether what stands in `terminal` is for a person to answer. Throws when it cannot be looked at. */
  asksPerson(terminal: string): Promise<boolean>;
  /**
   * Settles when these keys, or this text, choose the marked option of the prompt that stands in `terminal`, and an agent
   * may choose it there. Throws `AcceptRefused` otherwise, or when it cannot be looked at.
   */
  accepts(terminal: string, mark: AcceptMark, typed: { readonly keys: readonly string[] } | string): Promise<void>;
  /** Presses the keys of a `terminal.keys` call's params. Throws what the core answers instead. */
  press(params: object): Promise<void>;
  /** Settles once its `hc connect` has exited; nothing is looked at from then on. */
  stop(): Promise<void>;
  /** Kills its child if it has not exited, and returns the pids it killed. */
  kill(): readonly number[];
}

/**
 * The host's own line to its core for a look at a terminal and for a key between two looks: one `hc connect`, started at the
 * first look and kept.
 */
export function coreLook(core: HcTarget, open: (target: HcTarget) => ChildByteLink = spawnHcLink): CoreLook {
  let stopped = false;
  let child: ChildByteLink | undefined;
  let exited: Promise<void> = Promise.resolve();
  let connection: Promise<HcConnection> | undefined;
  const connect = (): Promise<HcConnection> => {
    if (stopped) return Promise.reject(new Error("the host is stopping"));
    if (connection !== undefined) return connection;
    const link = open(core);
    const gone = Promise.withResolvers<void>();
    child = link;
    exited = gone.promise;
    const opening = openOnCore(link, core);
    connection = opening;
    link.onClose(() => {
      gone.resolve();
      if (child === link) child = undefined;
      if (connection === opening) connection = undefined;
    });
    opening.catch(() => link.close());
    return opening;
  };
  const within = async <T>(ask: (hc: HcConnection, signal: AbortSignal) => Promise<T>): Promise<T> => {
    const signal = AbortSignal.timeout(LOOK_TIMEOUT_MS);
    const late = Promise.withResolvers<never>();
    signal.addEventListener("abort", () => late.reject(new Error(`no answer within ${LOOK_TIMEOUT_MS} ms`)));
    return Promise.race([connect().then((hc) => ask(hc, signal)), late.promise]);
  };
  return {
    asksPerson: (terminal) =>
      within((hc, signal) => asksPerson((method, params) => hc.callByName(method, params, { signal }), terminal)),
    accepts: (terminal, mark, typed) =>
      within((hc, signal) =>
        checkAccept(
          lookOver((method, params) => hc.callByName(method, params, { signal })),
          terminal,
          mark,
          typed,
        ),
      ),
    press: async (params) => void (await within((hc, signal) => hc.callByName("terminal.keys", params, { signal }))),
    stop: async () => {
      stopped = true;
      child?.close();
      await exited;
    },
    kill: () => {
      const left = child;
      if (left === undefined) return [];
      left.kill("SIGKILL");
      return [left.pid];
    },
  };
}
