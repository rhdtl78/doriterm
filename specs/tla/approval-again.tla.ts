// Answering a prompt that still stood after an answer: packages/protocol/src/approval-probe.ts, with `stood` and `probed` on
// the record (approval-records.ts, approval-clock.ts) and their use in answerApproval. The program reads its keys in the
// order they came, may read them long after they went in, and may read one and do nothing on it. Two clients answer; which
// of them has the claim is approval-claim.tla.ts, so here one of them at a time has it, and it may go away at any await. A
// claim that lapsed may be one whose key went in without being written down, so it counts as marked.
type Key = "answer" | "arrow";
type Outcome = "none" | "claimed" | "sent" | "unknown";
type Step = "idle" | "notes" | "arrow" | "waits" | "clears" | "answers" | "writes" | "looks";
const KEYS = 6;

let queue: Key[] = [];
let sent = 0;
// The program: which question it asks, whether its cursor has left the row noted on the record, what was answered.
let question = 1;
let moved = false;
let answers = { first: 0, second: 0 };

let outcome: Outcome = "none";
let stood = false;
let probed = false;
let step: Step = "idle";

export function programReads(acts: boolean) {
  const key = queue.shift();
  if (key === undefined || !acts) return;
  if (key === "arrow") {
    moved = true;
    return;
  }
  if (question === 1) answers.first++;
  else answers.second++;
  question++;
  moved = false;
}

export function claims() {
  if (step !== "idle" || question !== 1 || sent >= KEYS) return;
  if ((outcome === "sent" || outcome === "unknown") && !stood) return;
  if (outcome === "claimed") stood = true;
  outcome = "claimed";
  step = !stood ? "answers" : probed ? "waits" : "notes";
}

// The row the cursor is on goes on the record before the arrow goes in: a second arrow is never sent beside it.
export function notesTheRow() {
  if (step !== "notes") return;
  probed = true;
  moved = false;
  step = "arrow";
}

export function sendsArrow() {
  if (step !== "arrow" || sent >= KEYS) return;
  queue.push("arrow");
  sent++;
  step = "waits";
}

// The same prompt with its cursor on another row than the noted one.
export function seesArrow() {
  if (step !== "waits" || question !== 1 || !moved) return;
  step = "clears";
}

export function givesUp() {
  if (step !== "waits") return;
  outcome = "unknown";
  step = "idle";
}

export function clearsTheMark() {
  if (step !== "clears") return;
  stood = false;
  probed = false;
  step = "answers";
}

export function sendsAnswer() {
  if (step !== "answers" || question !== 1 || sent >= KEYS) return;
  queue.push("answer");
  sent++;
  step = "writes";
}

export function writesSent() {
  if (step !== "writes") return;
  outcome = "sent";
  step = "looks";
}

// afterKeys: at the end of the wait the prompt still stands, or it went.
export function looksAfter() {
  if (step !== "looks") return;
  if (question === 1) stood = true;
  step = "idle";
}

// The page closes, or the agent ends: its claim lapses later.
export function vanishes() {
  if (step === "idle") return;
  step = "idle";
}

const unread = (kind: Key) => queue.filter((key) => key === kind).length;

export const theNextQuestionGetsNoAnswer = () => answers.second === 0;
export const oneAnswerIsTaken = () => answers.first <= 1;
export const atMostOneAnswerIsUnread = () => unread("answer") <= 1;
export const atMostOneArrowIsUnread = () => unread("arrow") <= 1;
