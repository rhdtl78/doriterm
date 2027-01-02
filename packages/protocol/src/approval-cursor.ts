import { type ApprovalCore, liveScreen } from "./approval-live.ts";
import { type ApprovalMark, checkApproval } from "./approval-prompt.ts";
import { prefetchRecords, type RecordsRead } from "./approval-records.ts";
import { type PromptReply, type ReplySteps, replySteps } from "./approval-reply.ts";
import type { ScreenPrompt } from "./approval-rows.ts";
import { readScreenPrompt } from "./approval-screen.ts";
import { HcRpcError } from "./jsonrpc.ts";

/** How long a key is given to show on the screen, looked at after each wait, before it goes in again. */
const LOOK_WAITS_MS = [50, 100, 200, 400, 800];
/** How long the cursor has to be seen on the row before Enter: a program may draw its window again as it starts. */
const STAYS_WAITS_MS = [50, 100, 200, 300, 400];
/** How long a program is given to come to what follows its answer; it is quiet while it starts or ends. */
const NEXT_WAITS_MS = [...LOOK_WAITS_MS, 1600, 3200];
/** How often one step is pressed before the answer is given up. */
const TRIES = 4;

/** A row that only the cursor reaches, or that ends the program, and what choosing it needs. */
export interface FollowedRow {
  readonly core: ApprovalCore;
  readonly mark: ApprovalMark;
  readonly reply: PromptReply & { readonly option: string };
  readonly pause: (ms: number) => Promise<void>;
  /** Presses the arrows, which choose nothing. */
  readonly move: (keys: readonly string[]) => Promise<void>;
  /** Presses the key that chooses the row: the cursor's, or this one by its own key. */
  readonly choose: (keys: readonly string[]) => Promise<void>;
  /** Whether this answer still holds the prompt, by the records read beside the screen. */
  readonly isHeld: (read: RecordsRead) => boolean;
}

/** The key went in, and the same prompt was still seen at the end of the wait. */
export class PromptStood extends Error {
  override readonly name = "PromptStood";
}

const GONE = "the prompt went or changed before the row was chosen";
export const NO_KEY = "this row has no key that chooses it, so a person chooses it in the terminal";
const LAPSED = "the claim lapsed or was taken before the row was chosen";

async function look({ core, mark }: FollowedRow) {
  const reading = liveScreen(core, mark.terminal);
  const records = prefetchRecords(core, mark.terminal);
  const { terminal, screen } = await reading;
  const now = readScreenPrompt(terminal.status?.app ?? "", screen);
  return { check: checkApproval(mark, terminal, screen), now, terminal, screen, records };
}
type Look = Awaited<ReturnType<typeof look>>;

async function lookUntil(
  row: FollowedRow,
  isDone: (at: Look) => boolean,
  waits: readonly number[] = LOOK_WAITS_MS,
): Promise<Look> {
  const [ms = 0, ...later] = waits;
  await row.pause(ms);
  const at = await look(row);
  return isDone(at) || later.length === 0 ? at : lookUntil(row, isDone, later);
}

const stands = ({ check, now }: Look): boolean => check === "pending" && now !== undefined;

/**
 * Moves the cursor from where `from` shows it to the row, and sees it stay there. Each try is worked out anew from the
 * cursor on the live screen. Returns why it is not there, or undefined.
 */
async function moveCursor(row: FollowedRow, from: ScreenPrompt, tries = TRIES): Promise<string | undefined> {
  if (tries === 0) return "the cursor was not seen to stay on the row";
  const moves = replySteps(from, row.reply)?.moves;
  if (moves === undefined) return GONE;
  if (moves.length > 0) await row.move(moves);
  const isThere = ({ now }: Look): boolean => now?.cursor === row.reply.option;
  let at = await lookUntil(row, isThere);
  if (isThere(at)) at = await lookUntil(row, (next) => !isThere(next), STAYS_WAITS_MS);
  const hasStayed = stands(at) && isThere(at);
  // A window that is being drawn again may not be whole for a look.
  if (!stands(at)) at = await lookUntil(row, stands);
  if (at.now === undefined || !stands(at)) return GONE;
  if (!row.isHeld(await at.records())) return LAPSED;
  return hasStayed ? undefined : moveCursor(row, at.now, tries - 1);
}

const endsOn = ({ mark, reply }: Pick<FollowedRow, "mark" | "reply">): string | undefined =>
  mark.prompt.options.find(({ id }) => id === reply.option)?.ends;

/**
 * Whether what follows the choice is seen: the end of a program whose row ends it, else the program's own next word about
 * itself (at work, at rest, or its next question) with a screen to it.
 */
function hasFollowed({ mark, reply }: FollowedRow, { check, terminal, screen }: Look): boolean {
  const ends = endsOn({ mark, reply });
  if (ends !== undefined) return terminal.state !== "live" || (terminal.status == null && screen.includes(ends));
  const isNews = terminal.status?.app === mark.app && terminal.status_ms !== mark.statusMs;
  return terminal.state === "live" && check !== "pending" && isNews && screen.trim() !== "";
}

/**
 * Presses the key that chooses the row, and sees what follows. It goes in once: a program that took it late would take a
 * second one for its next question. Only the own key of a row that ends the program goes in again, each time while the same
 * prompt was seen to stand. Throws when nothing that fits the row was seen: the key went in, so what became of it is not
 * known.
 */
async function chooseRow(row: FollowedRow, steps: ReplySteps, tries = TRIES): Promise<void> {
  const isLast = endsOn(row) !== undefined;
  await row.choose(steps.keys);
  try {
    const at = await lookUntil(row, ({ check }) => check !== "pending", isLast ? LOOK_WAITS_MS : NEXT_WAITS_MS);
    if (at.check === "pending") {
      if (!isLast || steps.byCursor || tries === 1)
        throw new PromptStood("the program was not seen to take the key that chooses the row");
      if (!row.isHeld(await at.records())) throw new Error(LAPSED);
      return await chooseRow(row, steps, tries - 1);
    }
    if (hasFollowed(row, at) || hasFollowed(row, await lookUntil(row, (next) => hasFollowed(row, next), NEXT_WAITS_MS)))
      return;
  } catch (error) {
    if (!(error instanceof HcRpcError) || error.kind !== "not_found") throw error;
    // The terminal was removed with its program.
    if (isLast) return;
  }
  throw new Error("the prompt went, but what follows that row was not seen");
}

/**
 * Chooses a row and sees what follows. To one that only the cursor reaches, the cursor is moved and seen to stay before the
 * row's key goes in; for a row that takes typed text that key is left to the caller. Returns why the key did not go in, or
 * undefined; throws when it did and the row was not seen to be chosen.
 */
export async function chooseFollowed(
  row: FollowedRow,
  from: ScreenPrompt,
  steps: ReplySteps,
): Promise<string | undefined> {
  if (steps.keys.length === 0) return NO_KEY;
  const why = steps.byCursor ? await moveCursor(row, from) : undefined;
  if (why === undefined && row.reply.kind === "option") await chooseRow(row, steps);
  return why;
}
