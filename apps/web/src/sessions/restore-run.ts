import { localOf } from "@doriface/protocol";
import type { JsonObject, Terminal, TerminalRunParams } from "@doriface/protocol";
import type { Restorable } from "./restorable.ts";
import { restoreInPlace } from "./restore-place.ts";
import { restorePlan } from "./restore-plan.ts";

export interface RestoreDeps {
  readonly run: (params: TerminalRunParams) => Promise<Terminal>;
  /** A started terminal must not be started again, even when placing its pane fails. */
  readonly onStarted?: (stopped: string) => void;
  readonly editLayout: (machine: string | undefined, edit: (doc: JsonObject) => JsonObject | null) => Promise<unknown>;
  readonly typeWhenShown: (address: string, text: string) => void;
}

export interface Restored {
  readonly stopped: string;
  readonly address: string;
  readonly placed: boolean;
}

export async function restoreOne(row: Restorable, deps: RestoreDeps): Promise<Restored> {
  const plan = restorePlan(row);
  const started = await deps.run(plan.run);
  deps.onStarted?.(row.address);
  let placed = false;
  await deps.editLayout(row.machine, (doc) => {
    const next = restoreInPlace(doc, localOf(row.address), localOf(started.address));
    placed = next !== null;
    return next?.doc ?? null;
  });
  if (plan.typed !== null) deps.typeWhenShown(started.address, plan.typed);
  return { stopped: row.address, address: started.address, placed };
}

export function restoreAll(rows: readonly Restorable[], deps: RestoreDeps): Promise<readonly Restored[]> {
  // Each placement reads the layout left by the preceding placement.
  return rows.reduce<Promise<Restored[]>>(
    (pending, row) =>
      pending.then(async (done) => {
        done.push(await restoreOne(row, deps));
        return done;
      }),
    Promise.resolve([]),
  );
}
