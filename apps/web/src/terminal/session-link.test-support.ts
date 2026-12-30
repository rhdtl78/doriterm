import { jest } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { SessionInput, sessionInput } from "../connection/session-input.ts";

const lines = new Set<{ lineLost(): void }>();

/** Notes a line for `endLines`. */
export function ending<T extends { lineLost(): void }>(line: T): T {
  lines.add(line);
  return line;
}

/** Notes the line of a session that the app's own code opened. */
export function endingSession(connection: HcConnection): void {
  const input = sessionInput.get(connection);
  if (input !== undefined) ending(input);
}

/**
 * For `afterAll`: ends every line this file opened. A question that is still out keeps its line's clock running, and that
 * clock would ask for frames in the test files behind this one (line-clock.ts).
 */
export function endLines(): void {
  for (const line of lines) line.lineLost();
  lines.clear();
}

/** A connection with its session's input record, as the store opens one; `ask` answers its questions, by default never. */
export function sessionLink(
  ask: (machine: string | undefined) => Promise<unknown> = () => Promise.withResolvers<unknown>().promise,
): HcConnection {
  const link = {} as HcConnection;
  sessionInput.set(
    link,
    ending(
      new SessionInput(
        () => 0,
        (_, machine) => ask(machine),
        () => false,
      ),
    ),
  );
  return link;
}

/** A core that answers at once. */
export const answering = (): Promise<unknown> => Promise.resolve();

/** Under fake timers: the answers are heard, and what waited for them goes 100 ms later, up to three times in a row. */
export async function answersHeard(): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    for (let step = 0; step < 6; step += 1) await Promise.resolve();
    jest.advanceTimersByTime(100);
  }
}
