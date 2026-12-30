import { type Answerer, type AnswerResult, answerApproval, type ApprovalClock } from "./approval-answer.ts";
import { CANCELS } from "./approval-claude-rows.ts";
import { type ApprovalCore, liveScreen } from "./approval-live.ts";
import { type ApprovalMark, approvalKey, markApproval, screenHash } from "./approval-prompt.ts";
import { MAX_TYPED_ANSWER, type PromptReply, replyKeys, typedAnswer } from "./approval-reply.ts";
import { personOnlyPrompt, personOnlyShown } from "./approval-sign-in.ts";
import { readAnyPrompts, type ScreenPrompt } from "./approval-screen.ts";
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
 * typed. `not_closed`: keys went in, and the prompt was not seen to close.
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
  return line.length > MAX_LINE_TOLD ? `${line.slice(0, MAX_LINE_TOLD - 1)}…` : line;
}

/** Why a person answers what is asked here and cannot be read. */
function unreadWhy(terminal: Terminal, screen: string): string {
  const line = unknownLastLine(terminal, screen);
  const why = line === undefined ? "," : `: its last line "${line}" is not one Doriterm knows,`;
  return `what this terminal asks cannot be read whole${why} so a person answers it`;
}

/** The prompt that stands in a terminal, when an agent may answer it there; else it throws why not. */
function acceptable(terminal: Terminal, screen: string): ApprovalMark {
  const persons = (why: string): AcceptRefused => new AcceptRefused("person_only", `${why}; ${NOTHING}`);
  if (!openedByAgent(terminal))
    throw persons("nothing the core keeps shows that an agent opened this terminal, so a person answers in it");
  if (personOnlyShown(screen)) throw persons("a sign-in, a password or the choice of an account is a person's");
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

/** Whether these keys, or this text, are what the mark's labels stand for on the screen as it is now. */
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
  if (approvalKey(now) === mark.prompt && isSame(typed.keys, replyKeys(prompt, reply))) return true;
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

const CLOSE_WAITS_MS = [50, 100, 200, 400, 800, 1600, 3200, 3200];
const timer = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Whether the prompt is seen to go: answered, another one, or its terminal ended. */
async function isClosed(core: AcceptCore, asked: string, address: string, pause: (ms: number) => Promise<void>) {
  for (const ms of CLOSE_WAITS_MS) {
    // oxlint-disable-next-line no-await-in-loop -- the program takes a moment to go on
    await pause(ms);
    try {
      // oxlint-disable-next-line no-await-in-loop -- as above
      const { terminal, screen } = await liveScreen(core, address);
      const now = markApproval(terminal, screen);
      if (now === undefined || askedIn(now) !== asked) return true;
    } catch (error) {
      if (error instanceof HcRpcError && error.kind === "not_found") return true;
      throw new AcceptRefused(
        "not_closed",
        `the keys went in, but the terminal could not be read back: ${String(error)}`,
      );
    }
  }
  return false;
}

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
      throw new AcceptRefused("not_open", `${result.record.by} answers this prompt already; ${NOTHING}`);
    case "failed":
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
  const { terminal, screen } = await liveScreen(core, address);
  const approval = acceptable(terminal, screen);
  const reply = replyOf(approval.prompt, acceptance);
  if (reply === undefined) throw missing(approval.prompt, acceptance);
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
  if (!(await isClosed(core, mark.asked, approval.terminal, pause)))
    throw new AcceptRefused("not_closed", `the keys for ${quoted(labels)} went in, but the prompt still stands`);
  return { terminal: approval.terminal, labels };
}
