import type { HcConnection } from "@doriface/client";
import { useEffect, useState } from "react";
import { useRoster } from "../roster/use-roster.ts";

/** What a page shows of documents on the core it is connected to. Made once, outside a component. */
export interface DocValue<T> {
  /** The documents a change of which is worth another read. */
  readonly docs: ReadonlySet<string>;
  readonly read: (connection: HcConnection) => Promise<T>;
  /** What is shown until the first read. */
  readonly unread: T;
  /** Whether two values show the same, so a document that changed nothing shown draws nothing. */
  readonly same: (a: T, b: T) => boolean;
}

/**
 * `value` as this core has it. Read when the roster opens, on every change to its documents and
 * after a gap in the feed. A read that fails keeps what the last one said; the next change or gap reads it again.
 */
export function useDocValue<T>(connection: HcConnection, value: DocValue<T>): T {
  const { roster } = useRoster(connection);
  const [shown, setShown] = useState<{ readonly connection: HcConnection; readonly value: T }>();
  useEffect(() => {
    let live = true;
    let asked = 0;
    const read = (): void => {
      asked += 1;
      const mine = asked;
      void value.read(connection).then(
        (found) => {
          if (!live || mine !== asked) return undefined;
          setShown((held) =>
            value.same(held?.connection === connection ? held.value : value.unread, found)
              ? held
              : { connection, value: found },
          );
          return undefined;
        },
        () => undefined,
      );
    };
    const stops = [
      roster.onGap(read),
      roster.onDoc((machine, name) => (machine === null && value.docs.has(name) ? read() : undefined)),
    ];
    read();
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [connection, roster, value]);
  return shown?.connection === connection ? shown.value : value.unread;
}
