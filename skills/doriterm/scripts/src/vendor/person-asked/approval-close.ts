import { type ApprovalCore, liveScreen } from "./approval-live.ts";
import { type ApprovalMark, approvalKey, markApproval } from "./approval-prompt.ts";
import { update } from "./approval-records.ts";
import { HcRpcError } from "./jsonrpc.ts";

const CLOSE_WAITS_MS = [50, 100, 200, 400, 800, 1600, 3200, 3200];

/** What became of the prompt: it went and its program is still there, its program ended, it stands, or it can't be told. */
export type AfterKeys = "went" | "ended" | "stands" | { readonly unread: string };

/** Looks at a terminal after the keys of an answer, until its prompt is not the one `isAsked` knows. */
export async function afterKeys(
  core: Pick<ApprovalCore, "terminal" | "screen">,
  address: string,
  isAsked: (now: ApprovalMark) => boolean,
  pause: (ms: number) => Promise<void>,
): Promise<AfterKeys> {
  for (const ms of CLOSE_WAITS_MS) {
    // oxlint-disable-next-line no-await-in-loop -- the program takes a moment to go on
    await pause(ms);
    try {
      // oxlint-disable-next-line no-await-in-loop -- as above
      const { terminal, screen } = await liveScreen(core, address);
      const now = markApproval(terminal, screen);
      if (terminal.state !== "live") return "ended";
      if (now === undefined || !isAsked(now)) return "went";
    } catch (error) {
      if (error instanceof HcRpcError && error.kind === "not_found") return "ended";
      return { unread: String(error) };
    }
  }
  return "stands";
}

/** Writes beside this client's delivered answer that its prompt was still seen after it ({@link ApprovalRecord.stood}). */
export async function noteStood(core: ApprovalCore, mark: ApprovalMark, client: string): Promise<void> {
  const key = approvalKey(mark);
  await update(core, mark.terminal, (records) =>
    records.some((each) => each.prompt === key && each.client === client && each.outcome === "sent")
      ? records.map((each) =>
          each.prompt === key && each.client === client && each.outcome === "sent" ? { ...each, stood: true } : each,
        )
      : undefined,
  );
}
