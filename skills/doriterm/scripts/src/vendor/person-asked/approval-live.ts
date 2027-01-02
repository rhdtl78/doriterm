import type { Terminal } from "./__generated__/hc-api.ts";
import {
  type ApprovalCheck,
  type ApprovalMark,
  checkApproval,
  markApproval,
  waitsOnApproval,
} from "./approval-prompt.ts";
import type { ScreenPrompt } from "./approval-rows.ts";
import { cutShort, notDrawnYet, readScreenPrompt } from "./approval-screen.ts";
import type { JsonValue } from "./json.ts";

/**
 * The hc calls an approval needs, on the core that holds the terminal: the web client builds it from its hc connection,
 * the host from its own. `doc`/`setDoc` address a document on another machine with `on` (a terminal `box/t3`'s claim lives
 * on `box`); `setDoc` reports a version conflict as `"conflict"` instead of throwing.
 */
export interface ApprovalCore {
  terminal(address: string): Promise<Terminal>;
  /** The visible screen (`terminal.read`), with up to `history` lines above it (none unless given). */
  screen(address: string, history?: number): Promise<string>;
  keys(address: string, keys: readonly string[]): Promise<void>;
  /** Pastes `text` and presses Enter (`terminal.send` with `force`, since the agent is blocked on the dialog it answers). */
  send(address: string, text: string): Promise<void>;
  doc(name: string, on: string | undefined): Promise<{ readonly value: JsonValue; readonly version: number }>;
  setDoc(name: string, on: string | undefined, value: JsonValue, version: number): Promise<"ok" | "conflict">;
}

/** How many lines above the screen a dialog is looked for: a longer one is not read at all, never in part. */
export const DIALOG_HISTORY_LINES = 500;

/**
 * A terminal and its live screen, read together. When the agent asks and its dialog runs past the top of the screen, the
 * text goes on above it, as far as {@link DIALOG_HISTORY_LINES}. That text ends in the screen as it stands at that read, and
 * a dialog is only ever read at its bottom, so what is found is what stands there now.
 */
export async function liveScreen<T extends Pick<Terminal, "state" | "status">>(
  core: Pick<ApprovalCore, "screen"> & { terminal(address: string): Promise<T> },
  address: string,
): Promise<{ readonly terminal: T; readonly screen: string }> {
  const [terminal, screen] = await Promise.all([core.terminal(address), core.screen(address)]);
  if (!waitsOnApproval(terminal) || !cutShort(terminal.status?.app ?? "", screen)) return { terminal, screen };
  const [now, whole] = await Promise.all([core.terminal(address), core.screen(address, DIALOG_HISTORY_LINES)]);
  return { terminal: now, screen: whole };
}

/** How long a dialog is given to draw what it asks about, read again after each wait. */
const DRAWN_WAITS_MS = [20, 50, 100, 200, 400];
const timer = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What `read` gives once the dialog on its screen has drawn what it asks about, or after the last wait as it is then. */
export async function whenDrawn<T extends { readonly screen?: string | undefined }>(
  read: () => Promise<T>,
  pause: (ms: number) => Promise<void> = timer,
  waits: readonly number[] = DRAWN_WAITS_MS,
): Promise<T> {
  const live = await read();
  const [ms, ...later] = waits;
  if (ms === undefined || live.screen === undefined || !notDrawnYet(live.screen)) return live;
  await pause(ms);
  return whenDrawn(read, pause, later);
}

/** The prompt a terminal shows, read from the live screen once it is drawn, or nothing. */
export async function readApproval(
  core: ApprovalCore,
  address: string,
  pause?: (ms: number) => Promise<void>,
): Promise<ApprovalMark | undefined> {
  const { terminal, screen } = await whenDrawn(() => liveScreen(core, address), pause);
  return markApproval(terminal, screen);
}

/**
 * Is the marked prompt still there: a fresh `terminal.get` and `terminal.read` of the live screen, checked against the
 * mark, with the prompt as that screen shows it (where its cursor is, which boxes are checked). The card (#192, #669)
 * and a push notice's answer (#193) both call this right before pressing a key, and press nothing unless it says
 * `pending`.
 */
export async function livePrompt(
  core: ApprovalCore,
  mark: ApprovalMark,
): Promise<{ readonly check: ApprovalCheck; readonly now: ScreenPrompt | undefined }> {
  const { terminal, screen } = await liveScreen(core, mark.terminal);
  return { check: checkApproval(mark, terminal, screen), now: readScreenPrompt(terminal.status?.app ?? "", screen) };
}
