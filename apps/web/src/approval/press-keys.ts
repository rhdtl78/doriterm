import type { HcConnection } from "@doriface/client";
import { machineOf } from "@doriface/protocol";
import { keySequence } from "../terminal/keys.ts";
import { type MirroredScreen, mirroredScreen } from "../terminal/mirrored-screens.ts";

/** Enter follows pasted text once the program drew it, or after this pause for one that draws none, as the core does. */
const PASTE_PAUSE_MS = 300;

/**
 * The terminal this page has open at `address`, when it stands behind another machine: there the person's answer goes the
 * way of their own keyboard, into the terminal they have open.
 */
const openElsewhere = (address: string): MirroredScreen | undefined =>
  machineOf(address) === undefined ? undefined : mirroredScreen(address);

/** Presses the agent's own keys in a terminal: named keys (`enter`, `up`) or the character itself. */
export async function pressKeys(connection: HcConnection, address: string, keys: readonly string[]): Promise<void> {
  const open = openElsewhere(address);
  if (open === undefined) return void (await connection.call("terminal.keys", { terminal: address, keys }));
  if (!open.type(keys.map((key) => keySequence(key) ?? key).join(""), "keys")) throw new Error("the line is not up");
}

/** Pastes one line of text into the row that is open for it, then presses Enter. */
export async function pasteLine(connection: HcConnection, address: string, text: string): Promise<void> {
  const open = openElsewhere(address);
  if (open === undefined)
    return void (await connection.call("terminal.send", { terminal: address, text, force: true }));
  const taken = Promise.withResolvers<void>();
  const stop = open.onWritten(taken.resolve);
  const pause = setTimeout(taken.resolve, PASTE_PAUSE_MS);
  try {
    if (!open.type(text, "paste")) throw new Error("the line is not up");
    await taken.promise;
  } finally {
    clearTimeout(pause);
    stop();
  }
  if (!open.type("\r", "keys")) throw new Error("the line went down before Enter");
}
