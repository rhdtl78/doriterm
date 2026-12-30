import { randomBytes } from "node:crypto";
import { text, type Raw } from "./json.ts";

const made = (what: "spawned" | "restored"): string => `${what}-${randomBytes(6).toString("hex")}`;

/**
 * The params of a `terminal.run`, with a name when they have none: an agent's terminal is known by its name alone
 * (openedByAgent in src/vendor/person-asked), since a person starts one from a terminal too. Without it no prompt in the new
 * terminal can be accepted.
 */
export const namedLaunch = (params: Raw): Raw =>
  text(params, "name") === undefined ? { ...params, name: made("spawned") } : params;

/**
 * The name of a terminal that goes on for a stopped one: an agent's stays one, and another's says that it is not the
 * restorer's, whom the core shows as its parent.
 */
export const restoredName = (wasAgents: boolean): string =>
  made(wasAgents ? "spawned" : "restored");
