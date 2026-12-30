// Accepting a prompt by its option's label, in packages/protocol/src/approval-accept.ts: look at the terminal, find the
// label, claim the prompt (approval-answer.ts), look again and work out the keys, press them, see the prompt close. The
// SDK, the MCP server and the host that holds the terminal judge the keys by the same rules (checkAccept). The program, or
// a person at its screen, moves on at any time, and a person may answer from another device.
// One limit is hc's and stays visible here (`missed`): it cannot check and press in one step, so a prompt that comes
// between the last look and the keys gets them.
type Prompt = "asked" | "other" | "signIn" | "none";
type Opener = "agent" | "person" | "unknown";

let opener: Opener = "unknown";
let prompt: Prompt = "asked";
/** Each prompt has its own status time and turn, so the same words asked again are another prompt. */
let since = 1;
let label: "drawn" | "wrong" = "wrong";
let claim: "free" | "agent" | "person" = "free";
let phase: "start" | "looked" | "claimed" | "checked" | "pressed" | "accepted" | "not_closed" | "refused" = "start";
let lookedSince = 0;
let pressedOn: Prompt = "none";
let pressedSince = 0;
let personPressedSince = 0;
let missed = false;
let wrongLabelPressed = false;
let closedWhileOpen = false;

export function begin(who: Opener, asks: "drawn" | "wrong") {
  if (phase !== "start" || lookedSince !== 0) return;
  opener = who;
  label = asks;
}

export function programMovesOn(next: Prompt) {
  if (since >= 3) return;
  prompt = next;
  since++;
  claim = "free";
  if (phase === "checked") missed = true;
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
  phase = since === lookedSince ? "checked" : "refused";
}

export function press() {
  if (phase !== "checked") return;
  pressedOn = prompt;
  pressedSince = since;
  if (label === "wrong") wrongLabelPressed = true;
  phase = "pressed";
}

export function readBack(last: boolean) {
  if (phase !== "pressed") return;
  if (since !== lookedSince || prompt === "none") {
    phase = "accepted";
    closedWhileOpen = since === lookedSince && prompt !== "none";
  } else if (last) phase = "not_closed";
}

const isPressed = () => phase === "pressed" || phase === "accepted" || phase === "not_closed";

export const onlyAnAgentsTerminalIsPressed = () => !isPressed() || opener === "agent";
export const aLabelThatIsNotDrawnPressesNothing = () => !wrongLabelPressed;
export const aSignInIsNeverPressed = () => pressedOn !== "signIn" || missed;
export const onlyThePromptThatWasReadIsPressed = () => pressedSince === 0 || pressedSince === lookedSince || missed;
export const twoAnswersNeverPressOnePrompt = () => pressedSince === 0 || pressedSince !== personPressedSince || missed;
export const acceptedIsNeverWrong = () => !closedWhileOpen;
