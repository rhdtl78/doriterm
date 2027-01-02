import { type ApprovalClock, CLAIM_TTL_MS, clockOf, FENCE_MARGIN_MS, holds } from "./approval-clock.ts";
import { chooseFollowed, PromptStood } from "./approval-cursor.ts";
import { livePrompt, liveScreen, type ApprovalCore } from "./approval-live.ts";
import { leftRow, probeKey } from "./approval-probe.ts";
import { recordWith, settle } from "./approval-settle.ts";
import { type ApprovalMark, approvalKey, waitsOnApproval } from "./approval-prompt.ts";
import {
  type PromptReply,
  replyClass,
  replyLabel,
  replyMarked,
  replyShown,
  replySteps,
  typedAnswer,
} from "./approval-reply.ts";
import { isJsonObject } from "./json.ts";
import { HcRpcError } from "./jsonrpc.ts";
import {
  type Answerer,
  type ApprovalRecord,
  prefetchRecords,
  readRecords,
  type RecordsRead,
  update,
} from "./approval-records.ts";
import { readScreenPrompt, type ScreenPrompt } from "./approval-screen.ts";

export { approvalClock, CLAIM_TTL_MS, FENCE_MARGIN_MS, type ApprovalClock } from "./approval-clock.ts";
export { readApprovalRecord, type Answerer, type ApprovalOutcome, type ApprovalRecord } from "./approval-records.ts";

export type AnswerResult =
  | { readonly kind: "sent" }
  | { readonly kind: "stale" }
  /**
   * No key that answers went in: the re-check failed, or the claim lapsed before the press; anyone may answer again.
   * `attempt` names this answer's claim, which the same client may pass as `retake` if the `failed` record could not be
   * written. `moved`: the arrows to a row only the cursor reaches went in, and the cursor was not seen to stay there.
   */
  | { readonly kind: "failed"; readonly reason: string; readonly attempt: string; readonly moved?: true }
  /**
   * The key that answers may have reached the agent: its press failed, or it went in and the choice was not seen. The
   * prompt stays held, so nobody presses again.
   */
  | { readonly kind: "unknown"; readonly reason: string }
  /** Another answer holds this prompt; its record says who and what, and whether it was not seen to be taken (`stood`). */
  | { readonly kind: "lost"; readonly record: ApprovalRecord };

const NOT_READ_ON = "the program was not seen to read a key since the last answer";

/** The kind a host answers a key with that it did not press, since a person is asked there. */
const PERSON_ONLY = "person_only";

const failure = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** How long a typed row is given to open after its keys, before the text is pasted: re-read after each wait. */
const ENTRY_WAITS_MS = [50, 100, 200, 400, 800, 1600];

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Waits until the live screen shows what the keys were pressed for (the agent still waits, and `ready` accepts its
 * prompt), returning the document read alongside that screen for the caller's fence before it goes on.
 */
async function screenReady(
  core: ApprovalCore,
  address: string,
  ready: (now: ScreenPrompt) => boolean,
  pause: (ms: number) => Promise<void>,
  waits: readonly number[] = ENTRY_WAITS_MS,
): Promise<RecordsRead | undefined> {
  const [ms, ...later] = waits;
  if (ms === undefined) return undefined;
  await pause(ms);
  const checking = liveScreen(core, address);
  const fence = prefetchRecords(core, address);
  const { terminal, screen } = await checking;
  if (!waitsOnApproval(terminal)) return undefined;
  const now = readScreenPrompt(terminal.status?.app ?? "", screen);
  if (now === undefined || !ready(now)) return screenReady(core, address, ready, pause, later);
  return fence();
}

/**
 * Answer one prompt with the agent's own keys, once across every client.
 *
 * 1. Claim it in the terminal's approval document with a compare-and-set (`doc.set` at the version read). A record that
 *    holds the prompt (`claimed` and watched for less than CLAIM_TTL_MS on this client's own clock, or `sent`, `stale`,
 *    `unknown`) makes this answer lose. The only claim of its own a client takes over is the one it names by attempt id
 *    in `retake`, from an answer it saw end as `failed`.
 * 2. Re-read the live screen: press only if the marked prompt is still there and the rows the keys pick there carry
 *    the words the card showed. The keys are worked out on that screen (where its cursor is, which boxes are
 *    checked): the row's own key, ↑/↓ to a row only the cursor reaches, the boxes to toggle and the submit, or the
 *    cancel.
 * 3. Fence: re-read the document; press only if the prompt's record is still this answer's own claim and this client's
 *    monotonic and wall clocks both say the claim is younger than CLAIM_TTL_MS - FENCE_MARGIN_MS (a sleeping page's
 *    monotonic clock may stand still). Otherwise nothing is pressed (`failed`). Read the document beside the screen
 *    in step 2, but check ownership and age after both replies: a slow screen can outlive the claim.
 * 4. Press the keys, then record `sent`. A row only the cursor reaches is chosen in steps (approval-cursor.ts): the
 *    arrows, then, only once the live screen shows the cursor staying on it, the key that chooses it. A row that ends the
 *    program is chosen with its own key. Of both, what follows is looked for before `sent` is told. Boxes with no review after them are sent by a key of its own, pressed only once
 *    the live screen shows them as chosen and the fence still holds. A press that throws is `unknown`: it may have landed, so the prompt stays held
 *    until the screen moves. For typed text, the keys open its row; the text is pasted (one line, no control
 *    characters) only once the live screen shows that row open and the fence of step 3 still holds (read beside that
 *    screen read), and is `unknown` otherwise, since keys were pressed. `sent` is written at the version of the last
 *    fence's read, without reading the document again.
 *
 * A prompt that still stood after an answer (`stood` on its record) takes another one, but first an arrow: the program reads
 * its keys in order, so only once the arrow is seen to work was the answer before it read, and lost (approval-probe.ts).
 *
 * The fences assume every client writing the document keeps live claims (`retained` in approval-records.ts). A client
 * older than v0.1.23 trims it with `slice(-16)` and can evict a live claim after a fence's read (in step 2, before the
 * screen reply), and this answer still presses on that read. The gap closes once no such client writes to the core.
 *
 * `wallMs` is only shown to people. Two limits stay: a key already on the wire when its claim lapses, and someone
 * typing in the terminal itself; both need a conditional `terminal.keys` in hc (herdrdev/herdr-core#122).
 */
export interface AnswerOptions {
  /** This client's own clock; one per core by default. */
  readonly clock?: ApprovalClock;
  /** The attempt id of this client's own earlier `failed` answer, whose claim it may take over. */
  readonly retake?: string;
  /** This device's wall clock, read only against itself (default `Date.now`): it keeps running while a page sleeps. */
  readonly wall?: () => number;
  /** Waits between re-reads of the screen while a typed row opens (default a timer). */
  readonly pause?: (ms: number) => Promise<void>;
}

export async function answerApproval(
  core: ApprovalCore,
  mark: ApprovalMark,
  reply: PromptReply,
  who: Answerer,
  wallMs: number,
  options: AnswerOptions = {},
): Promise<AnswerResult> {
  const clock = options.clock ?? clockOf(core);
  const key = approvalKey(mark);
  const claimedAt = clock.now();
  const wall = options.wall ?? Date.now;
  const wallClaimedAt = wall();
  let before: ApprovalRecord | undefined;
  let claim: ApprovalRecord = {
    prompt: key,
    answer: replyClass(mark.prompt, reply),
    choice: replyLabel(mark.prompt, reply).slice(0, 200),
    ...who,
    atMs: wallMs,
    attempt: crypto.randomUUID(),
    outcome: "claimed",
  };
  const taken = await update(
    core,
    mark.terminal,
    (records) => {
      if (records.some((record) => record.prompt === key && holds(record, clock, options.retake, who.client)))
        return undefined;
      before = records.findLast((record) => record.prompt === key);
      // A claim that lapsed was left by someone who may have pressed its key without writing that down.
      const lapsed = before?.outcome === "claimed" && before.attempt !== options.retake ? true : undefined;
      claim = recordWith(claim, "claimed", { stood: before?.stood ?? lapsed, probed: before?.probed });
      return [...records.filter((record) => record.prompt !== key), claim];
    },
    undefined,
    clock,
  );
  const winner = taken?.findLast((record) => record.prompt === key);
  if (taken !== undefined) return winner === undefined ? { kind: "stale" } : { kind: "lost", record: winner };

  const text = reply.kind === "text" ? typedAnswer(reply.text) : undefined;
  const holdsFence = (read: RecordsRead): boolean => {
    const current = read.records.findLast((record) => record.prompt === key);
    return (
      current?.client === claim.client &&
      current.attempt === claim.attempt &&
      current.outcome === "claimed" &&
      clock.now() - claimedAt < CLAIM_TTL_MS - FENCE_MARGIN_MS &&
      wall() - wallClaimedAt < CLAIM_TTL_MS - FENCE_MARGIN_MS
    );
  };
  let press: RecordsRead | undefined;
  let steps: ReturnType<typeof replySteps>;
  let shown: ScreenPrompt | undefined;
  try {
    const checking = livePrompt(core, mark);
    const fence = prefetchRecords(core, mark.terminal);
    const live = await checking;
    // The keys are worked out on the live screen, and only for rows that still carry the words the card showed.
    shown = live.now;
    steps = shown === undefined || !replyShown(mark.prompt, shown, reply) ? undefined : replySteps(shown, reply);
    if (
      live.check !== "pending" ||
      shown === undefined ||
      steps === undefined ||
      (reply.kind === "text" && text === undefined)
    ) {
      await settle(core, mark, claim, "stale");
      return { kind: "stale" };
    }
    const read = await fence();
    press = holdsFence(read) ? read : undefined;
  } catch (error) {
    // Nothing was pressed. Release the claim as `failed` if the document is reachable; if it is not, it lapses after
    // CLAIM_TTL_MS of every other client's watch.
    await settle(core, mark, claim, "failed").catch(() => undefined);
    return { kind: "failed", reason: failure(error), attempt: claim.attempt ?? "" };
  }
  if (press === undefined) {
    await settle(core, mark, claim, "failed").catch(() => undefined);
    return {
      kind: "failed",
      reason: "the claim lapsed or was taken before the key press; nothing was pressed",
      attempt: claim.attempt ?? "",
    };
  }
  const pause = options.pause ?? wait;
  let moved: { readonly moved?: true } = {};
  let hasAnswered = false;
  const move = async (keys: readonly string[]) => {
    await core.keys(mark.terminal, keys);
    moved = { moved: true };
  };
  const choose = async (keys: readonly string[]) => {
    await core.keys(mark.terminal, keys);
    hasAnswered = true;
  };
  try {
    if (claim.stood === true) {
      if (claim.probed === undefined) {
        const arrow = probeKey(shown);
        if (arrow === undefined) {
          // Nothing can show whether the program read the answer before.
          await settle(core, mark, claim, "failed").catch(() => undefined);
          return { kind: "lost", record: before ?? claim };
        }
        claim = recordWith(claim, "claimed", { stood: true, probed: shown.cursor });
        await settle(core, mark, claim, "claimed");
        if (!holdsFence(await readRecords(core, mark.terminal))) {
          claim = recordWith(claim, "claimed", { stood: true });
          await settle(core, mark, claim, "failed").catch(() => undefined);
          return {
            kind: "failed",
            reason: "the claim lapsed or was taken; nothing was pressed",
            attempt: claim.attempt ?? "",
          };
        }
        await move([arrow]);
      }
      const now = await leftRow(core, mark, claim.probed ?? "", pause);
      if (now !== undefined) {
        claim = recordWith(claim, "claimed");
        await settle(core, mark, claim, "claimed");
      }
      press = await readRecords(core, mark.terminal);
      steps = now === undefined || !holdsFence(press) ? undefined : replySteps(now, reply);
      if (now === undefined || steps === undefined) {
        await settle(core, mark, claim, "failed").catch(() => undefined);
        return { kind: "failed", reason: NOT_READ_ON, attempt: claim.attempt ?? "", ...moved };
      }
      shown = now;
    }
    if (steps.isFollowed && "option" in reply) {
      const isHeld = (read: RecordsRead): boolean => {
        press = read;
        return holdsFence(read);
      };
      const why = await chooseFollowed({ core, mark, reply, pause, move, choose, isHeld }, shown, steps);
      if (why !== undefined) {
        await settle(core, mark, claim, "failed").catch(() => undefined);
        return { kind: "failed", reason: why, attempt: claim.attempt ?? "", ...moved };
      }
    }
    if (!steps.isFollowed || reply.kind === "text") await choose(steps.keys);
  } catch (error) {
    // The host there takes no keys by a call while a person is asked. Where it says that none went in, the prompt is let go,
    // unless one that answers went in before.
    const refused =
      !hasAnswered &&
      error instanceof HcRpcError &&
      error.kind === PERSON_ONLY &&
      isJsonObject(error.data) &&
      error.data["pressed"] === 0;
    if (error instanceof PromptStood) claim = recordWith(claim, "claimed", { stood: true });
    // The arrow did not go in, so the next answer may send it.
    if (refused && claim.probed !== before?.probed && moved.moved === undefined)
      claim = recordWith(claim, "claimed", { stood: true });
    await settle(core, mark, claim, refused ? "failed" : "unknown").catch(() => undefined);
    return refused
      ? { kind: "failed", reason: failure(error), attempt: claim.attempt ?? "", ...moved }
      : { kind: "unknown", reason: failure(error) };
  }
  try {
    if (reply.kind === "text" && text !== undefined) {
      const opened = (now: ScreenPrompt) => now.typing === true && now.cursor === reply.option;
      const open = await screenReady(core, mark.terminal, opened, pause);
      if (open === undefined)
        throw new Error("the row for a typed answer did not open; its keys were pressed, the text was not sent");
      // The row took time to open: the claim is checked again, as before the keys, right before the text goes in.
      if (!holdsFence(open))
        throw new Error(
          "the claim lapsed or was taken while the typed row opened; its keys were pressed, the text was not sent",
        );
      press = open;
      await core.send(mark.terminal, text);
    }
    const { confirm } = shown;
    if (reply.kind === "checked" && confirm !== undefined) {
      const chosen = (now: ScreenPrompt) => now.ready === true && replyMarked(mark.prompt, now, reply);
      const marked = await screenReady(core, mark.terminal, chosen, pause);
      if (marked === undefined || !holdsFence(marked))
        throw new Error("the boxes were not seen as chosen; their keys were pressed, the answer was not sent");
      press = marked;
      await core.keys(mark.terminal, [confirm]);
    }
  } catch (error) {
    await settle(core, mark, claim, "unknown").catch(() => undefined);
    return { kind: "unknown", reason: failure(error) };
  }
  // The key was delivered. If `sent` cannot be written, the claim lapses later and the screen re-check finds no prompt.
  // Written at the version of the last fence, whose record is this claim: no read in between (#2718).
  await settle(core, mark, claim, "sent", press).catch(() => undefined);
  return { kind: "sent" };
}
