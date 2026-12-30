import type { Terminal } from "./__generated__/hc-api.ts";
import { type ApprovalCore, liveScreen } from "./approval-live.ts";
import { askUnread } from "./approval-claude-ask.ts";
import { permissionFooter } from "./approval-claude-rows.ts";
import { lastIndex, optionRow } from "./approval-rows.ts";
import { drawnInPart, readAnyPrompts } from "./approval-screen.ts";
import { personOnlyShown } from "./approval-sign-in.ts";

/** A line the cursor of an agent's menu or input is drawn on. */
const CURSOR = /^\s*[❯›]/;
/** The states in which a program does not wait; any other word counts as waiting. */
const RESTS: ReadonlySet<string> = new Set(["idle", "working", "done", "error"]);

/**
 * Whether plain keys or text would answer something that is not theirs to answer: a prompt of any kind (an agent chooses
 * its option by the label, `acceptPrompt`), a sign-in, a password, or anything that cannot be told from one.
 *
 * The screen decides. What an agent says of itself never lets keys through: one that waits takes none. One that says it
 * does not wait takes none either while a prompt, a sign-in, a question that is not read whole, a dialog that ends in
 * Claude Code's keys to confirm or cancel, or a menu is up there: the lowest cursor on the screen is on a numbered row.
 */
export function personAsked({ status }: Pick<Terminal, "status">, screen: string): boolean {
  if (personOnlyShown(screen) || readAnyPrompts(screen).length > 0) return true;
  const waits = status != null && !RESTS.has(status.state);
  const lines = screen.split("\n");
  if (waits || drawnInPart("claude-code", screen) || askUnread(lines)) return true;
  if (permissionFooter(lines[lastIndex(lines, (line) => line.trim() !== "")] ?? "")) return true;
  return optionRow(lines[lastIndex(lines, (line) => CURSOR.test(line))] ?? "") !== undefined;
}

/** `personAsked` of a terminal as the core shows it now; a core that does not answer throws. */
export async function terminalAsksPerson(
  core: Pick<ApprovalCore, "screen"> & { terminal(address: string): Promise<Pick<Terminal, "state" | "status">> },
  address: string,
): Promise<boolean> {
  const { terminal, screen } = await liveScreen(core, address);
  return personAsked(terminal, screen);
}
