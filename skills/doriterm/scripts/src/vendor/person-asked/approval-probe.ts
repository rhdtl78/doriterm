import { type ApprovalCore, livePrompt } from "./approval-live.ts";
import type { ApprovalMark } from "./approval-prompt.ts";
import type { ScreenPrompt } from "./approval-rows.ts";

/** How long the arrow is given to show, looked at after each wait. */
const PROBE_WAITS_MS = [50, 100, 200, 400, 800, 1600];

/** The arrow that takes the cursor to a row beside it, never to one that takes typed text: a key there would be text. */
export function probeKey({ options, cursor, typing }: ScreenPrompt): "down" | "up" | undefined {
  const at = options.findIndex(({ id }) => id === cursor);
  if (at === -1 || typing === true) return undefined;
  if (options[at + 1]?.typed === false) return "down";
  return options[at - 1]?.typed === false ? "up" : undefined;
}

/**
 * Whether the program has read every key sent to it. It reads them in the order they came, so once the cursor of the same
 * prompt has left `row`, where it stood when the one arrow went in, the answer sent before that arrow was read, and did
 * nothing. A program that has yet to read that answer meets the arrow in what follows, where it chooses nothing. Returns
 * the prompt as it is then, or undefined.
 */
export async function leftRow(
  core: ApprovalCore,
  mark: ApprovalMark,
  row: string,
  pause: (ms: number) => Promise<void>,
  waits: readonly number[] = PROBE_WAITS_MS,
): Promise<ScreenPrompt | undefined> {
  const [ms, ...later] = waits;
  if (ms === undefined) return undefined;
  await pause(ms);
  const { check, now } = await livePrompt(core, mark);
  if (check !== "pending") return undefined;
  if (now?.cursor !== undefined && now.cursor !== row) return now;
  return leftRow(core, mark, row, pause, later);
}
