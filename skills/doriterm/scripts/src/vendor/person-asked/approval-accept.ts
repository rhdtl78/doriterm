import { type Answerer, type AnswerResult, answerApproval, type ApprovalClock } from "./approval-answer.ts";
import { CANCELS } from "./approval-claude-rows.ts";
import { afterKeys, noteStood } from "./approval-close.ts";
import { NO_KEY } from "./approval-cursor.ts";
import { type ApprovalCore, liveScreen, whenDrawn } from "./approval-live.ts";
import { probeKey } from "./approval-probe.ts";
import { type ApprovalMark, approvalKey, markApproval, screenHash } from "./approval-prompt.ts";
import { MAX_TYPED_ANSWER, type PromptReply, replyKeys, replySteps, typedAnswer } from "./approval-reply.ts";
import { personOnlyPrompt, personOnlyShown } from "./approval-sign-in.ts";
import { notDrawnYet, readAnyPrompts, type ScreenPrompt } from "./approval-screen.ts";
import { isJsonObject } from "./json.ts";
import { HcRpcError } from "./jsonrpc.ts";
import { personAsked } from "./person-asked.ts";
import { openedByAgent } from "./terminal-opener.ts";
import type { Terminal } from "./__generated__/hc-api.ts";

/**
 * What an agent accepts: one row by its exact label, or the rows to check in a list of boxes. `text` goes with the label
 * of a row that takes typed words, and with no other.
 */
export interface Acceptance {
  readonly labels: readonly string[];
  readonly text?: string | undefined;
}

/**
 * What goes with the keys, so that whoever lets keys through (the SDK, or the host of the machine that holds the
 * terminal) can judge them by the same rules: the labels, and the prompt they were chosen on (`approvalKey`). It proves
 * nothing by itself: {@link checkAccept} reads the terminal again. The first keys of an answer may change the prompt's
 * own text, and its key with it (a box is ticked, Codex opens its notes): what follows them is held to `asked` instead.
 */
export interface AcceptMark {
  readonly labels: readonly string[];
  readonly prompt: string;
  /** Which question it is, whatever is chosen in it by now: every step of one dialog has its own. */
  readonly asked: string;
}

/**
 * Why nothing was accepted. `person_only`: a person answers it. `option_missing`: no such row. `not_open`: no prompt, or
 * another one by now. `unread`: the terminal could not be read or claimed. In all of them, and in `usage`, nothing was
 * typed. `not_closed`: keys went in, and the option was not seen to be chosen or the prompt not seen to close.
 */
export type AcceptCode = "person_only" | "option_missing" | "not_open" | "unread" | "usage" | "not_closed";

export class AcceptRefused extends Error {
  override readonly name = "AcceptRefused";
  readonly code: AcceptCode;
  constructor(code: AcceptCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** The core calls of an accept: those of any answer, its keys and text with the mark that lets them through. */
export interface AcceptCore extends Omit<ApprovalCore, "keys" | "send"> {
  keys(address: string, keys: readonly string[], mark: AcceptMark): Promise<void>;
  send(address: string, text: string, mark: AcceptMark): Promise<void>;
}

const NOTHING = "nothing was typed";
const quoted = (labels: readonly string[]): string => labels.map((label) => JSON.stringify(label)).join(", ");
const isSame = (a: readonly string[], b: readonly string[] | undefined): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** The mark in a call's `accept`, or undefined when it is none. */
export function acceptMarkOf(value: unknown): AcceptMark | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const labels: unknown = Reflect.get(value, "labels");
  const prompt: unknown = Reflect.get(value, "prompt");
  const asked: unknown = Reflect.get(value, "asked");
  if (!Array.isArray(labels) || !labels.every((label) => typeof label === "string")) return undefined;
  return typeof prompt === "string" && typeof asked === "string" ? { labels, prompt, asked } : undefined;
}

const askedIn = ({ statusMs, turn, prompt }: ApprovalMark): string =>
  screenHash(JSON.stringify([statusMs, turn, prompt.question, prompt.command, prompt.step?.index]));

/** The mark of these labels, chosen on this prompt. */
export const markAccept = (approval: ApprovalMark, labels: readonly string[]): AcceptMark => ({
  labels,
  prompt: approvalKey(approval),
  asked: askedIn(approval),
});

const MAX_LINE_TOLD = 160;
/**
 * The last line of the dialog on the screen, when that line alone keeps it from being read: with a known one in its place
 * it is read whole. A line that offers no cancel is no dialog's last one, and no other line of the screen is ever told.
 */
function unknownLastLine(terminal: Terminal, screen: string): string | undefined {
  const lines = screen.trimEnd().split("\n");
  const last = lines.pop() ?? "";
  if (!CANCELS.test(last) || markApproval(terminal, [...lines, " esc to cancel"].join("\n")) === undefined)
    return undefined;
  const line = last.replaceAll(/\s+/g, " ").replaceAll(/\p{C}/gu, "").trim();
  const characters = [...line];
  return characters.length > MAX_LINE_TOLD ? `${characters.slice(0, MAX_LINE_TOLD - 1).join("")}…` : line;
}

/** Why a person answers what is asked here and cannot be read. */
function unreadWhy(terminal: Terminal, screen: string): string {
  const line = unknownLastLine(terminal, screen);
  const why = line === undefined ? "," : `: its last line ${JSON.stringify(line)} is not one Doriterm knows,`;
  return `what this terminal asks cannot be read whole${why} so a person answers it`;
}

/** The prompt that stands in a terminal, when an agent may answer it there; else it throws why not. */
function acceptable(terminal: Terminal, screen: string): ApprovalMark {
  const persons = (why: string): AcceptRefused => new AcceptRefused("person_only", `${why}; ${NOTHING}`);
  if (!openedByAgent(terminal))
    throw persons("nothing the core keeps shows that an agent opened this terminal, so a person answers in it");
  if (personOnlyShown(screen)) throw persons("a sign-in, a password or the choice of an account is a person's");
  if (notDrawnYet(screen)) throw new AcceptRefused("unread", `the change it asks about is not drawn yet; ${NOTHING}`);
  const mark = markApproval(terminal, screen);
  // Claude Code draws its first question a moment before its first word about itself.
  if (mark === undefined && terminal.status == null && readAnyPrompts(screen).length > 0)
    throw new AcceptRefused("unread", `the program has not said yet that it waits; ${NOTHING}`);
  if (mark === undefined)
    throw personAsked(terminal, screen)
      ? persons(unreadWhy(terminal, screen))
      : new AcceptRefused("not_open", `this terminal shows no prompt; ${NOTHING}`);
  if (personOnlyPrompt(mark.prompt))
    throw persons("a sign-in, a password, the choice of an account or a purchase is a person's");
  return mark;
}

/** The reply these labels make on this prompt; undefined when a label is no row of it, or two rows have it. */
function replyOf(prompt: ScreenPrompt, { labels, text }: Acceptance): PromptReply | undefined {
  const rows = labels.flatMap((label) => {
    const named = prompt.options.filter((option) => option.label === label);
    return named.length === 1 ? named : [];
  });
  const [row, ...more] = rows;
  if (row === undefined || rows.length !== labels.length || new Set(labels).size !== labels.length) return undefined;
  if (prompt.multi) {
    const hasBoxes = text === undefined && rows.every((option) => option.checked !== undefined);
    return hasBoxes ? { kind: "checked", options: rows.map((option) => option.id) } : undefined;
  }
  if (more.length > 0 || row.typed !== (text !== undefined)) return undefined;
  return text === undefined ? { kind: "option", option: row.id } : { kind: "text", option: row.id, text };
}

function missing(prompt: ScreenPrompt, { labels, text }: Acceptance): AcceptRefused {
  const typed = prompt.options.find((option) => option.typed && labels.includes(option.label));
  const why =
    typed !== undefined && text === undefined
      ? `${quoted([typed.label])} takes typed text: pass the text with that label`
      : text === undefined
        ? `the prompt has no option ${quoted(labels)}`
        : `the prompt has no option ${quoted(labels)} that takes typed text`;
  return new AcceptRefused(
    "option_missing",
    `${why}; ${NOTHING}. Its options: ${quoted(prompt.options.map(({ label }) => label))}`,
  );
}

/**
 * Whether these keys, or this text, are what the mark's labels stand for on the screen as it is now. Where the cursor has
 * to go to the row first, that is all that may go in: the key that chooses it is judged by a look of its own.
 */
function fits(now: ApprovalMark, mark: AcceptMark, typed: { readonly keys: readonly string[] } | string): boolean {
  const { prompt } = now;
  if (typeof typed === "string") {
    const open = prompt.options.find((option) => option.id === prompt.cursor);
    const isOpen = prompt.typing === true && open?.typed === true && isSame(mark.labels, [open.label]);
    return isOpen && askedIn(now) === mark.asked && typedAnswer(typed) === typed;
  }
  const { labels } = mark;
  const reply = replyOf(prompt, { labels }) ?? replyOf(prompt, { labels, text: "typed next" });
  if (reply === undefined) return false;
  const steps = replySteps(prompt, reply);
  // The arrow that shows whether the program has read on chooses nothing (approval-probe.ts).
  const arrow = probeKey(prompt);
  const probe = arrow === undefined ? undefined : [arrow];
  const next = steps !== undefined && steps.keys.length > 0 && steps.moves.length > 0 ? steps.moves : steps?.keys;
  if (approvalKey(now) === mark.prompt && (isSame(typed.keys, next) || isSame(typed.keys, probe))) return true;
  const checked = prompt.options.filter((option) => option.checked === true).map((option) => option.id);
  return (
    reply.kind === "checked" &&
    prompt.ready === true &&
    prompt.confirm !== undefined &&
    isSame(typed.keys, [prompt.confirm]) &&
    isSame(
      checked,
      reply.options.toSorted((a, b) => Number(a) - Number(b)),
    ) &&
    askedIn(now) === mark.asked
  );
}

/**
 * Lets the keys or the text of an accept through, or throws {@link AcceptRefused}: the terminal is read here and now, and
 * an agent may answer it, the marked prompt still stands, and what is typed is what the marked labels stand for there.
 */
export async function checkAccept(
  core: Pick<ApprovalCore, "terminal" | "screen">,
  address: string,
  mark: AcceptMark,
  typed: { readonly keys: readonly string[] } | string,
): Promise<void> {
  const { terminal, screen } = await liveScreen(core, address);
  if (!fits(acceptable(terminal, screen), mark, typed))
    throw new AcceptRefused("not_open", `the prompt changed, or these keys do not choose its option; ${NOTHING}`);
}

export interface AcceptOptions {
  readonly who: Answerer;
  /** Keys the caller names itself: exactly the option's own, or nothing is pressed. */
  readonly keys?: readonly string[] | undefined;
  readonly clock?: ApprovalClock;
  /** Waits between two looks at the screen (default a timer). */
  readonly pause?: ((ms: number) => Promise<void>) | undefined;
}

const timer = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const REFUSALS: readonly AcceptCode[] = ["person_only", "not_open", "unread"];

/** The refusal of whoever judged the keys, when it says that none went in. */
function refusalIn(error: unknown): AcceptRefused | undefined {
  if (!(error instanceof HcRpcError) || !isJsonObject(error.data) || error.data["pressed"] !== 0) return undefined;
  const code = REFUSALS.find((each) => each === error.kind) ?? (error.kind === "screen_unread" ? "unread" : undefined);
  return code === undefined ? undefined : new AcceptRefused(code, error.message);
}

/** Throws unless the keys went in. */
function sentOrThrow(result: AnswerResult, labels: readonly string[], refusal: AcceptRefused | undefined): void {
  switch (result.kind) {
    case "sent":
      return;
    case "stale":
      throw new AcceptRefused("not_open", `the prompt changed before ${quoted(labels)} was chosen; ${NOTHING}`);
    case "lost":
      if (result.record.stood === true)
        throw new AcceptRefused(
          "person_only",
          `the last answer was not seen to be taken, and nothing here can show whether it was read; ${NOTHING}`,
        );
      throw new AcceptRefused("not_open", `${result.record.by} answers this prompt already; ${NOTHING}`);
    case "failed":
      if (result.moved === true)
        throw new AcceptRefused(
          "not_closed",
          `${quoted(labels)} was not chosen, though keys went in: ${result.reason.replace(`; ${NOTHING}`, "")}`,
        );
      throw refusal ?? new AcceptRefused("unread", `${result.reason}; ${NOTHING}`);
    case "unknown":
      throw new AcceptRefused("not_closed", `the keys may have gone in: ${result.reason}`);
  }
}

/**
 * Accepts the prompt that stands in a terminal an agent opened: the option is found by its exact label on the live screen
 * and chosen with the prompt's own keys, once across every client ({@link answerApproval}), and the prompt is seen to
 * close. Throws {@link AcceptRefused} otherwise. There is no default: a label that is not there chooses nothing.
 */
export async function acceptPrompt(
  core: AcceptCore,
  address: string,
  acceptance: Acceptance,
  { who, keys, clock, pause = timer }: AcceptOptions,
): Promise<{ readonly terminal: string; readonly labels: readonly string[] }> {
  const { labels, text } = acceptance;
  if (text !== undefined && (typedAnswer(text) === undefined || text.length > MAX_TYPED_ANSWER))
    throw new AcceptRefused("usage", `the text is empty or longer than ${MAX_TYPED_ANSWER} characters; ${NOTHING}`);
  const { terminal, screen } = await whenDrawn(() => liveScreen(core, address), pause);
  const approval = acceptable(terminal, screen);
  const reply = replyOf(approval.prompt, acceptance);
  if (reply === undefined) throw missing(approval.prompt, acceptance);
  const steps = replySteps(approval.prompt, reply);
  if (steps?.keys.length === 0) throw new AcceptRefused("person_only", `${NO_KEY}; ${NOTHING}`);
  if (keys !== undefined && !isSame(keys, replyKeys(approval.prompt, reply)))
    throw new AcceptRefused("usage", `these keys do not choose ${quoted(labels)}; ${NOTHING}`);
  const mark = markAccept(approval, labels);
  let refusal: AcceptRefused | undefined;
  const answering: ApprovalCore = {
    terminal: (at) => core.terminal(at),
    screen: (at, history) => core.screen(at, history),
    doc: (name, on) => core.doc(name, on),
    setDoc: (name, on, value, version) => core.setDoc(name, on, value, version),
    keys: async (at, pressed) => {
      try {
        await core.keys(at, pressed, mark);
      } catch (error) {
        refusal = refusalIn(error);
        if (refusal === undefined) throw error;
        // answerApproval lets the prompt go for others when it is told this way that nothing was pressed.
        const data = { kind: "person_only", pressed: 0 };
        throw new HcRpcError({ code: -32_000, message: refusal.message, data });
      }
    },
    send: (at, words) => core.send(at, words, mark),
  };
  const options = { pause, ...(clock === undefined ? {} : { clock }) };
  sentOrThrow(await answerApproval(answering, approval, reply, who, Date.now(), options), labels, refusal);
  const accepted = { terminal: approval.terminal, labels };
  // Such a row was seen to be followed by what fits it (approval-cursor.ts).
  if (reply.kind === "option" && steps?.isFollowed === true) return accepted;
  const after = await afterKeys(core, approval.terminal, (now) => askedIn(now) === mark.asked, pause);
  if (after === "went") return accepted;
  if (after === "stands") await noteStood(answering, approval, who.client).catch(() => undefined);
  const told = { stands: "the prompt still stands", ended: "its program ended" };
  const why = typeof after === "string" ? told[after] : `the terminal could not be read back: ${after.unread}`;
  throw new AcceptRefused("not_closed", `the keys for ${quoted(labels)} went in, but ${why}`);
}
