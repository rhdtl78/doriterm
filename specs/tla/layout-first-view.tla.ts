// apps/web/src/workspace: two new terminals asked for in a row while their runs have not answered, and a view opened
// meanwhile (panels/use-panels.ts openPanel, use-tab-opening.ts addTab, use-machine-runs.ts start, use-type-ahead.ts
// left + wentToPanel). The layout starts empty; the feed may list a terminal before its run answers, and it is then shown
// in a tab no document holds. Writes go one at a time, in the order they were asked, each decided on the document it
// lands on. `left`: only the person's own acts are noted (wentToPanel notes the panel at the newest hold; a terminal's
// view taking focus notes that terminal), never the app moving the view: a terminal in view ending and the app falling
// back to a neighbour tab (end1/end2) leaves `went` alone. Left out: refused writes, other devices, and picks of an
// existing tab.
type Space = 0 | 1 | 2 | 3 | 4; // none, or the write that made it: start 1's, start 2's, the panel's, the adoption's
type View = "nothing" | "terminal1" | "terminal2" | "panel";
let asked1 = false;
let asked2 = false;
let latest = 0; // the newest hold taken (TypeAhead's next)
let wentPanel = 0; // the newest hold when the person opened a panel (wentToPanel: went.set("", next))
let wentTerminal2 = 0; // the newest hold when terminal 2's view took the keyboard (focusin notes its pane)
let listed1 = false;
let listed2 = false;
let alone: 0 | 1 | 2 = 0; // the terminal the feed shows alone in a tab no document holds
let answered1 = false;
let answered2 = false;
let gone1 = false; // terminal 1 ended: its tab is gone
let gone2 = false;
let adopting = false;
let terminalSpace1: Space = 0;
let terminalSpace2: Space = 0;
let panelSpace: Space = 0;
let view: View = "nothing";
let fallen = false; // the app fell back after the terminal in view ended (end1/end2)
let opened = false; // the person opened the panel
let kept = 0; // the terminal shown alone when the panel opened: its tab is saved with the panel
let panelWaits = false; // its write is queued
let place1Waits = false;
let place2Waits = false;
let adoptWaits = false;

export const ask1 = () => {
  if (asked1) return;
  asked1 = true;
  latest = 1;
};
export const ask2 = () => {
  if (!asked1 || asked2) return;
  asked2 = true;
  latest = 2;
};
// The feed lists each terminal: the first live one is shown alone until a document holds a tab.
export const list1 = () => {
  if (!asked1 || listed1) return;
  listed1 = true;
  if (alone === 0 && terminalSpace1 === 0 && terminalSpace2 === 0 && panelSpace === 0) alone = 1;
};
export const list2 = () => {
  if (!asked2 || listed2) return;
  listed2 = true;
  if (alone === 0 && terminalSpace1 === 0 && terminalSpace2 === 0 && panelSpace === 0) alone = 2;
};
// The person's act, a step of its own: openPanel notes the panel at the newest hold (wentToPanel: went.set("", next)) and
// shows it. The app never notes a pane of its own.
export const openPanel = () => {
  if (opened) return;
  opened = true;
  kept = alone;
  panelWaits = true;
  view = "panel";
  fallen = false;
  wentPanel = latest;
};
// use-type-ahead.ts left: the person went to a pane other than the terminal's own since its hold. A terminal 2 whose
// view took the keyboard notes pane terminal 2, so an older start still waiting opens behind the newer one.
const left = (which: 1 | 2): boolean => {
  if (which === 1) return wentPanel >= 1 || wentTerminal2 >= 1;
  return wentPanel >= 2;
};
// The run answers and the terminal is placed: in view, or behind once the person went elsewhere. The newest start's
// view takes the keyboard (focusin notes its own pane); an older start's placement claims no keyboard while a newer
// hold waits (withoutClaim), so it notes nothing.
export const answer1 = () => {
  if (!asked1 || answered1) return;
  answered1 = true;
  place1Waits = true;
  if (!left(1)) {
    view = "terminal1";
    fallen = false;
  }
};
export const answer2 = () => {
  if (!asked2 || answered2) return;
  answered2 = true;
  place2Waits = true;
  if (!left(2)) {
    view = "terminal2";
    fallen = false;
    wentTerminal2 = latest;
  }
};
// The app moving the view, steps of their own that leave `went` alone: the terminal in view ends, and the app falls
// back to the neighbour tab (or nothing).
export const end1 = () => {
  if (!answered1 || gone1) return;
  gone1 = true;
  if (view === "terminal1") {
    view = answered2 && !gone2 ? "terminal2" : "nothing";
    fallen = true;
  }
};
export const end2 = () => {
  if (!answered2 || gone2) return;
  gone2 = true;
  if (view === "terminal2") {
    view = answered1 && !gone1 ? "terminal1" : "nothing";
    fallen = true;
  }
};
// Adoption of a listed terminal no tab shows (use-adopt-loose.ts); on its first look at once, else after a grace.
export const adopt = () => {
  if (!listed1 || adopting) return;
  adopting = true;
  adoptWaits = true;
};
// newTabWrite: a terminal already shown is not written again, and a shown-alone tab is saved with the write.
export const place1Lands = () => {
  if (!place1Waits) return;
  place1Waits = false;
  if (terminalSpace1 === 0) terminalSpace1 = panelSpace !== 0 ? panelSpace : terminalSpace2 !== 0 ? terminalSpace2 : 1;
  if (terminalSpace2 === 0 && (alone === 2 || kept === 2)) terminalSpace2 = terminalSpace1;
  alone = 0;
};
export const place2Lands = () => {
  if (!place2Waits) return;
  place2Waits = false;
  if (terminalSpace2 === 0) terminalSpace2 = panelSpace !== 0 ? panelSpace : terminalSpace1 !== 0 ? terminalSpace1 : 2;
  if (terminalSpace1 === 0 && (alone === 1 || kept === 1)) terminalSpace1 = terminalSpace2;
  alone = 0;
};
export const adoptLands = () => {
  if (!adoptWaits) return;
  adoptWaits = false;
  if (terminalSpace1 === 0) terminalSpace1 = panelSpace !== 0 ? panelSpace : terminalSpace2 !== 0 ? terminalSpace2 : 4;
  alone = 0;
};
// The panel joins the terminal's space, or is saved with the terminal shown alone in one.
export const panelLands = () => {
  if (!panelWaits) return;
  panelWaits = false;
  const home = terminalSpace1 !== 0 ? terminalSpace1 : terminalSpace2 !== 0 ? terminalSpace2 : 0;
  panelSpace = home === 0 ? 3 : home;
  if (kept === 1 && terminalSpace1 === 0) terminalSpace1 = panelSpace;
  if (kept === 2 && terminalSpace2 === 0) terminalSpace2 = panelSpace;
  alone = 0;
};

const sameSpace = (a: Space, b: Space): boolean => a === 0 || b === 0 || a === b;
export const oneSpace = () =>
  sameSpace(terminalSpace1, terminalSpace2) &&
  sameSpace(terminalSpace1, panelSpace) &&
  sameSpace(terminalSpace2, panelSpace);
export const openedStaysInView = () =>
  !opened ||
  view === "panel" ||
  fallen ||
  (view === "terminal1" && wentPanel < 1) ||
  (view === "terminal2" && wentPanel < 2);
export const newestShown = () => !answered2 || gone2 || wentPanel >= 2 || view === "terminal2";
export const waitedForIsShown = () =>
  (!answered1 || gone1 || wentPanel >= 1 || wentTerminal2 >= 1 || view === "terminal1" || view === "terminal2") &&
  (!answered2 || gone2 || wentPanel >= 2 || view === "terminal2");
