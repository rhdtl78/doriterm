// A terminal a restart stopped, as `dt.sessions` lists it, from its row in hc.
import { count, list, text, type Raw } from "./json.ts";
import { LOCAL } from "./rpc.ts";
import { programOf, rerunsSafely, stripControls } from "./session-command.ts";
import { isProtected } from "./terminals.ts";

/** hc's reasons for a program that did not end by itself but went with its core or machine. */
const WENT_WITH_ITS_MACHINE = new Set([
  "stopped_by_restart",
  "server_stop",
  "host_shutdown",
  "holder_lost",
]);

export type Restorable = {
  readonly address: string;
  readonly name: string;
  readonly machine: string;
  readonly folder: string;
  readonly command: readonly string[];
  readonly endedMs: number | null;
  /** A bare shell or an agent re-runs; anything else gets a new shell, and its command only back as text. */
  readonly rerun: boolean;
  /** A person opened it: restored or dismissed only with their words in `asked`. */
  readonly protected: boolean;
  /** The pane that showed it, when a tab still does. */
  readonly pane?: string;
};

const machineOf = (address: string): string => {
  const slash = address.lastIndexOf("/");
  return slash < 0 ? LOCAL : address.slice(0, slash);
};

/** Null for a terminal that still runs or ended by itself. */
export const rowOf = (raw: Raw): Restorable | null => {
  const address = text(raw, "address");
  if (address === undefined || !WENT_WITH_ITS_MACHINE.has(text(raw, "reason") ?? "")) return null;
  const command = list(raw, "argv").filter((word) => typeof word === "string");
  return {
    address,
    name: stripControls(text(raw, "name") ?? text(raw, "title") ?? programOf(command)),
    machine: machineOf(address),
    folder: text(raw, "cwd") ?? "",
    command,
    endedMs: count(raw, "finished_ms") ?? null,
    rerun: rerunsSafely(command),
    protected: isProtected({ name: text(raw, "name") }),
  };
};
