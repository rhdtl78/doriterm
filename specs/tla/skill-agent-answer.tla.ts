// Accepting a prompt by its option's label, in packages/protocol/src/approval-accept.ts: look at the terminal, find the
// label, claim the prompt (approval-answer.ts), look again and work out the keys, press them, see the prompt close. The
// SDK, the MCP server and the host that holds the terminal judge the keys by the same rules (checkAccept). The program, or
// a person at its screen, moves on at any time, its program may end, and a person may answer from another device. A row that
// only the cursor reaches takes two steps (approval-cursor.ts): the arrows, then its key once the cursor was seen to stay
// there; a program that draws its window again puts the cursor back. A second answer to a prompt that still stood is
// approval-again.tla.ts.
// One limit is hc's and stays visible here (`missed`): it cannot check and press in one step, so a prompt that comes
// between the last look and the keys gets them.
type Prompt = "asked" | "other" | "signIn" | "none";
type Opener = "agent" | "person" | "unknown";
type Row = "ownKey" | "byCursor";

let opener: Opener = "unknown";
let prompt: Prompt = "asked";
/** Each prompt has its own status time and turn, so the same words asked again are another prompt. */
let since = 1;
let label: "drawn" | "wrong" = "wrong";
let claim: "free" | "agent" | "person" = "free";
let phase: "start" | "looked" | "claimed" | "moving" | "checked" | "pressed" | "accepted" | "not_closed" | "refused" =
  "start";
let row: Row = "ownKey";
let cursorOnRow = false;
let redraws = 0;
let hasEnded = false;
let tookOther = false;
let lookedSince = 0;
let pressedOn: Prompt = "none";
let pressedSince = 0;
let personPressedSince = 0;
let missed = false;
let wrongLabelPressed = false;
let closedWhileOpen = false;
let closedByItsEnd = false;

export function begin(who: Opener, asks: "drawn" | "wrong", reached: Row) {
  if (phase !== "start" || lookedSince !== 0) return;
  opener = who;
  label = asks;
  row = reached;
}

export function programMovesOn(next: Prompt) {
  if (since >= 3 || hasEnded) return;
  prompt = next;
  cursorOnRow = false;
  since++;
  claim = "free";
  if (phase === "checked") missed = true;
}

// As it starts, a program may draw its window twice: the cursor is back where it began.
export function drawsAgain() {
  if (redraws === 1 || phase === "checked" || hasEnded) return;
  redraws++;
  cursorOnRow = false;
}

export function programEnds() {
  if (prompt === "none") return;
  hasEnded = true;
  prompt = "none";
}

export function look() {
  if (phase !== "start") return;
  const mayAnswer = opener === "agent" && prompt !== "signIn" && prompt !== "none" && label === "drawn";
  lookedSince = since;
  phase = mayAnswer ? "looked" : "refused";
}

export function takeClaim() {
  if (phase !== "looked") return;
  if (claim !== "free") {
    phase = "refused";
    return;
  }
  claim = "agent";
  phase = "claimed";
}

/** From the app's card, which takes the same claim. */
export function personAnswers() {
  if (claim !== "free" || prompt === "none") return;
  claim = "person";
  personPressedSince = since;
}

export function lookAgain() {
  if (phase !== "claimed") return;
  if (since !== lookedSince || hasEnded) phase = "refused";
  else phase = row === "byCursor" ? "moving" : "checked";
}

export function movesTheCursor() {
  if (phase === "moving" && since === lookedSince) cursorOnRow = true;
}

// moveCursor: the cursor was seen to stay on the row of the same prompt; without that nothing is chosen.
export function seesItStay(stays: boolean) {
  if (phase !== "moving") return;
  phase = stays && cursorOnRow && since === lookedSince && !hasEnded ? "checked" : "refused";
}

export function press() {
  if (phase !== "checked") return;
  pressedOn = prompt;
  pressedSince = since;
  if (label === "wrong") wrongLabelPressed = true;
  if (row === "byCursor" && !cursorOnRow && since === lookedSince && !hasEnded) tookOther = true;
  phase = "pressed";
}

export function readBack(last: boolean) {
  if (phase !== "pressed") return;
  if (hasEnded) phase = "not_closed";
  else if (since !== lookedSince || prompt === "none") {
    phase = "accepted";
    closedWhileOpen = since === lookedSince && prompt !== "none";
    closedByItsEnd = hasEnded;
  } else if (last) phase = "not_closed";
}

const isPressed = () => phase === "pressed" || phase === "accepted" || phase === "not_closed";

export const onlyAnAgentsTerminalIsPressed = () => !isPressed() || opener === "agent";
export const aLabelThatIsNotDrawnPressesNothing = () => !wrongLabelPressed;
export const aSignInIsNeverPressed = () => pressedOn !== "signIn" || missed;
export const onlyThePromptThatWasReadIsPressed = () => pressedSince === 0 || pressedSince === lookedSince || missed;
export const twoAnswersNeverPressOnePrompt = () => pressedSince === 0 || pressedSince !== personPressedSince || missed;
export const acceptedIsNeverWrong = () => !closedWhileOpen;
export const noOtherRowIsChosen = () => !tookOther;
export const anEndedProgramIsNotAccepted = () => phase !== "accepted" || !closedByItsEnd;
