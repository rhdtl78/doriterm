import { machineOf } from "@doriface/protocol";

/** Opening attaches not yet answered, by connection and by the machine their address names (null: the core itself). */
const unanswered = new WeakMap<object, Map<string | null, Set<Promise<unknown>>>>();

/** Counts `stream`, just asked for, among the opening attaches until it is answered. */
export function trackOpening(connection: object, address: string, stream: Promise<unknown>): void {
  const byMachine = unanswered.get(connection) ?? new Map<string | null, Set<Promise<unknown>>>();
  unanswered.set(connection, byMachine);
  const machine = machineOf(address) ?? null;
  const pending = byMachine.get(machine) ?? new Set<Promise<unknown>>();
  byMachine.set(machine, pending);
  pending.add(stream);
  const forget = (): void => {
    pending.delete(stream);
  };
  stream.then(forget, forget);
}

/**
 * Settles once every opening attach to `machine` (null: the core itself) sent so far has been answered. A layout write
 * waits for it (#1351): hc makes a document durable on disk while it holds its state, so an attach that reached the
 * core behind that write waited for the disk, by tens to hundreds of ms on a busy one.
 */
export function openingAttachesAnswered(connection: object, machine: string | null): Promise<unknown> {
  const pending = unanswered.get(connection)?.get(machine);
  return pending === undefined || pending.size === 0 ? Promise.resolve() : Promise.allSettled(pending);
}
