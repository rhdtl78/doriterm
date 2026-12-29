// What stands in a terminal while an agent asks, as Claude Code and Codex draw it, and what a program says of itself.
import type { Raw } from "../../src/json.ts";

const RULE = "─".repeat(40);
export const PERMISSION = [
  RULE,
  " Bash command",
  " Create the probe file",
  "╌".repeat(40),
  " touch probe-a.txt",
  "╌".repeat(40),
  " Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. No",
  "",
  " tab to amend · esc to cancel",
].join("\n");
export const CHOICE = [
  RULE,
  "  Ask · Database",
  "",
  "  Which database should it use?",
  "  ❯ 1. Postgres",
  "    2. SQLite",
  "    3. Type something else",
  "",
  "  enter to select · esc to cancel",
].join("\n");

const TITLE = ["▔".repeat(36), "  Login"];
/** Claude Code's place for the code of a sign-in, at 36 columns. */
export const PASTE_CODE = [
  ...TITLE,
  "  Browser didn't open? Use the URL",
  "  below to sign in (c to copy)",
  "",
  "https://claude.ai/xxxxx/xxxxxxxxx",
  "",
  "  Paste code here if prompted",
  "  >",
  "",
  "  esc to cancel",
].join("\n");
export const SIGN_IN_MENU = [
  ...TITLE,
  "",
  "  Select login method:",
  "",
  "  ❯ 1. Claude account with subscription",
  "    2. Anthropic Console account",
  "",
  "  esc to cancel",
].join("\n");
export const CODEX_KEY = [
  "  Welcome to Codex, OpenAI's",
  "command-line coding agent",
  "",
  "> Use your own OpenAI API key for",
  "usage-based billing",
  "",
  "  Paste or type your API key below.",
  "  Press enter to save",
].join("\n");
/** A question whose answer already holds words the person typed. */
export const OWN_WORDS = [
  RULE,
  "  Ask · Checks",
  "",
  "  Which checks should run?",
  "    1. [ ] Lint",
  "    2. [ ] Types",
  "    3. [✔]  my own words",
  "  ❯    Submit",
  "",
  "  enter to confirm · esc to cancel",
].join("\n");

export const blocked = (app: string, kind?: string): Raw => ({
  app,
  state: "blocked",
  ...(kind && { kind }),
});
export const idle = (app: string): Raw => ({ app, state: "idle" });
