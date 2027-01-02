// catchUp (apps/web/src/terminal/history-backfill.ts): a reattach adds to the view the rows that left the core's screen
// while its line was down. A row is its number in the program's output, counted as it scrolls into the core's history.
// The view's history ends at row 1. The program keeps printing all along, and the core paints the screen and answers the
// reads in any order: a read taken before or after the paint is not its end, and the history is read once more. A look
// is two reads, one with history and one without, which must show the same screen. The core holds the newest KEPT rows,
// and the first step asks for fewer than that. Wraps, resizes, erased rows and repeated text are left to
// history-backfill.test.ts, and so is a core that never holds still: it is said as a gap, and rows can come twice then.
const VIEW_END = 1;
const KEPT = 3;
let printed = 1;
let asked = false;
let painted = 0;
let round = 1;
let step = 1;
let tries = 0;
let above = -1;
/** Looks in a row that the program printed into, and whether one of those was used all the same. */
let moved = 0;
let torn = false;
/** What the readings of this round found, before it is held against the paint. */
let found = "";
let first = 0;
let last = 0;
let outcome = "";
let from = 0;
let to = 0;

const finish = (kind: string, end: number) => {
  outcome = kind;
  from = kind === "recovered" ? VIEW_END + 1 : first;
  to = end;
};

export const print = () => {
  if (printed < 6) printed += 1;
};
export const attach = () => {
  asked = true;
};
export const paint = () => {
  if (asked && painted === 0) painted = printed;
};
export const readWithHistory = () => {
  if (!asked || above !== -1 || found !== "" || outcome !== "") return;
  above = printed;
};
export const readScreen = () => {
  if (above === -1) return;
  const same = above === printed;
  const read = above;
  above = -1;
  if (read !== printed) moved += 1;
  if (!same) {
    tries += 1;
    if (tries === 3) outcome = "unknown";
    return;
  }
  if (read !== printed) torn = true;
  moved = 0;
  tries = 0;
  const held = step === 1 ? 1 : KEPT;
  first = read > held ? read - held + 1 : 1;
  last = read;
  if (first <= VIEW_END) found = "recovered";
  else if (step === 1) step = 2;
  else found = "gap";
};
// The paint is here and so is the round's reading. The paint is its end, or the history is read again: that one is newer.
export const compare = () => {
  if (found === "" || painted === 0 || outcome !== "") return;
  if (last === painted) finish(found, last);
  else if (round === 1) {
    round = 2;
    step = 1;
    found = "";
  } else finish(found, last > painted ? painted : last);
};

export const recoveredIsExact = () => outcome !== "recovered" || (from === VIEW_END + 1 && to === painted);
export const oneScreenPerLook = () => !torn;
export const threeLooksAtMost = () => moved < 3 || outcome === "unknown";
export const nothingDrawnTwice = () => to <= painted;
export const gapOnlyWhenRowsAreGone = () => outcome !== "gap" || printed - KEPT + 1 > VIEW_END;
export const secondReadIsNewer = () => round === 1 || found === "" || last >= painted;
