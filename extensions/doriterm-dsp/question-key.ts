/**
 * The names of the keys that omo's question widget knows, in each of the ways a terminal can send them. These are omo's
 * default keys: an extension cannot read a rebound one, so a key put on `tui.select.confirm` passes as any other.
 */
const KITTY = /^\u001b\[(\d+)(?::\d*)*(?:;(\d+)(?::(\d+))?)?(?:;[\d:]+)?u$/;
const ARROW = /^\u001b(?:O|\[(?:1;\d+(?::(\d+))?)?)([ABCD])$/;
const MODIFY_OTHER = /^\u001b\[27;(\d+);(\d+)~$/;
const ARROWS: Readonly<Record<string, string>> = { A: "up", B: "down", C: "right", D: "left" };
const CODES: ReadonlyMap<number, string> = new Map([
  [9, "tab"],
  [13, "enter"],
  [27, "escape"],
  [127, "backspace"],
  [57414, "enter"],
]);
const PLAIN: ReadonlyMap<string, string> = new Map([
  ["\r", "enter"],
  ["\n", "enter"],
  ["\u001b\r", "enter"],
  ["\u001bOM", "enter"],
  ["\t", "tab"],
  ["\u001b[Z", "tab"],
  ["\u001b", "escape"],
  ["\u007f", "backspace"],
  ["\b", "backspace"],
]);
const RELEASE = "3";
const CTRL_ALT = 6;

/** A key that means something to omo's question widget: its name, or the character it types. Any other input is undefined. */
export function questionKey(data: string): string | undefined {
  const plain = PLAIN.get(data);
  if (plain !== undefined) return plain;
  const arrow = ARROW.exec(data);
  if (arrow !== null) return arrow[1] === RELEASE ? undefined : ARROWS[arrow[2] ?? ""];
  const kitty = KITTY.exec(data);
  const other = MODIFY_OTHER.exec(data);
  if (kitty !== null || other !== null) {
    if (kitty?.[3] === RELEASE) return undefined;
    const code = Number(kitty?.[1] ?? other?.[2]);
    const mods = Number(kitty?.[2] ?? other?.[1] ?? 1) - 1;
    const named = CODES.get(code);
    if (named !== undefined) return named;
    return (mods & CTRL_ALT) === 0 && code >= 32 && code < 57344 ? String.fromCodePoint(code) : undefined;
  }
  return data !== "" && !/\p{Cc}/u.test(data) ? data : undefined;
}
