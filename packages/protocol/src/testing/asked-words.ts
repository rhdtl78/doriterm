import { readFileSync } from "node:fs";
import type { Status } from "../__generated__/hc-api.ts";
import { personAsked } from "../person-asked.ts";

export const RECORDED = `${import.meta.dir}/claude-screens`;
export const screen = (name: string) => readFileSync(`${RECORDED}/${name}`, "utf8");
export const claude = (fields: Partial<Status> = {}): Status => ({
  app: "claude-code",
  state: "blocked",
  kind: "question",
  ...fields,
});
export const asked = (status: Status | null, text: string) => personAsked({ status }, text);

/** Everything an agent may say of itself, true or not. */
export const WORDS: readonly (Status | null)[] = [
  null,
  claude(),
  claude({ kind: "permission" }),
  { app: "claude-code", state: "idle" },
  { app: "claude-code", state: "working" },
  { app: "codex", state: "blocked", kind: "question" },
  { app: "omo", state: "blocked", kind: "question" },
  { app: "omo", state: "working" },
];
