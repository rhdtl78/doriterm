import { asksAccount, asksSecret, canSpend, isPersonsMatter } from "./approval-person-words.ts";
import { lastIndex, ruleAt, type ScreenPrompt } from "./approval-rows.ts";

/** Codex heads each page of its sign-in with this, and nothing else. */
const CODEX = /^ {2}Welcome to Codex, OpenAI's/;
/** Codex's input line, once it is signed in. */
const CODEX_INPUT = /^›(?: |$)/;
/** Claude Code's sign-in is a dialog of this title under a rule. */
const CLAUDE_TITLE = /^ {2}Login$/;
/** What a page of it asks for: a screen too small for the title shows this alone, its input on the same line or below. */
const CLAUDE_ASKS =
  /^ {0,2}(?:Select login method:|How do you want to sign in\?|Paste code here if prompted|Do you want to use this API key\?)(?:$| *>)/;

/** Whether Claude Code or Codex shows a page of its sign-in: a choice of the way in, a link, or a place for a code or key. */
function signInShown(screen: string): boolean {
  const lines = screen.split("\n").map((line) => line.trimEnd());
  const codex = lines.findLastIndex((line) => CODEX.test(line));
  if (codex !== -1 && !lines.slice(codex).some((line) => CODEX_INPUT.test(line))) return true;
  return lines.some(
    (line, at) => (CLAUDE_TITLE.test(line) && ruleAt(lines[at - 1] ?? "", 0, "▔")) || CLAUDE_ASKS.test(line),
  );
}

const LIST_CURSOR = /^\s*[❯›>]\s/;

/** Whether the program asks for a secret on the last line, or for an account from a list that ends the screen. */
function entryShown(lines: readonly string[]): boolean {
  const end = lastIndex(lines, (line) => line !== "");
  if (asksSecret(lines[end] ?? "")) return true;
  const list = lines.slice(lastIndex(lines, (line) => line === "", end) + 1, end + 1);
  const asked = list.findIndex(asksAccount);
  return asked !== -1 && list.slice(asked + 1).some((line) => LIST_CURSOR.test(line));
}

/**
 * Whether what stands on the screen is never an agent's to answer, in any terminal: a sign-in, a password or another
 * secret, or the choice of an account.
 */
export const personOnlyShown = (screen: string): boolean =>
  signInShown(screen) || entryShown(screen.split("\n").map((line) => line.trimEnd()));

/** The part of a permission's row that repeats the command it is about. */
const REPEATED = /(?:don['’]t ask again|always allow).*/i;

/**
 * Whether a prompt an agent drew asks for one of these, or can mean spending money. A permission or a plan has a fixed
 * form: its question and its rows say so, and the command, file or plan it is about may hold any words. A question holds
 * the agent's own words throughout, so all of it counts, with what stands above it.
 */
export function personOnlyPrompt(prompt: Omit<ScreenPrompt, "block">): boolean {
  const { kind, question, options, body, context, step } = prompt;
  const words = [question, ...options.flatMap(({ label, detail }) => [label, detail ?? ""])];
  if (words.some(isPersonsMatter)) return true;
  if (kind !== "question") return words.some((text) => canSpend(text.replace(REPEATED, "")));
  return [...words, ...(step?.titles ?? []), body, context.join(" ")].some(canSpend);
}
