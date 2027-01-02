import type { ApprovalCore } from "./approval-live.ts";
import type { ApprovalMark } from "./approval-prompt.ts";
import { type ApprovalOutcome, type ApprovalRecord, type RecordsRead, update } from "./approval-records.ts";

/** A record with this outcome, and only these marks of an answer before it. */
export function recordWith(
  record: ApprovalRecord,
  outcome: ApprovalOutcome,
  { stood, probed }: { readonly stood?: true | undefined; readonly probed?: string | undefined } = {},
): ApprovalRecord {
  const { stood: _stood, probed: _probed, ...rest } = record;
  return { ...rest, outcome, ...(stood && { stood }), ...(probed !== undefined && { probed }) };
}

/**
 * Sets the outcome and the marks of exactly this answer's record (prompt, client and attempt), never another answer's.
 * `read` is the fence's own read, when the answer has one: the record is written at its version, without reading it again.
 */
export async function settle(
  core: ApprovalCore,
  mark: ApprovalMark,
  mine: ApprovalRecord,
  outcome: ApprovalOutcome,
  read?: RecordsRead,
): Promise<void> {
  // Until the program was seen to read on, a client that does not know `stood` must not take the prompt for free.
  const told = mine.stood === true && outcome === "failed" ? "unknown" : outcome;
  const ours = (record: ApprovalRecord) =>
    record.prompt === mine.prompt && record.client === mine.client && record.attempt === mine.attempt;
  await update(
    core,
    mark.terminal,
    (records) =>
      records.some(ours)
        ? records.map((record) => (ours(record) ? recordWith(record, told, mine) : record))
        : undefined,
    read,
  );
}
