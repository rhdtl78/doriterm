/**
 * The keys of a waiting question while a native view draws the session. omo's own question widget holds the keyboard,
 * and its state is not on the card: its first option is marked from the start, Space selects one, a letter opens an own
 * answer. So a key goes to the widget only when what it does there is what the card shows, and Enter sends the choice
 * marked on the card, or nothing and says why (#5503).
 *
 * What one view has drawn counts as shown to all: with two devices on the card, a choice made on one can be sent by the
 * other's Enter until the slower screen has caught up.
 */
import {
  answerQuestionWidget,
  askUserAnswerText,
  isEditor,
  loneQuestion,
  questionWidget,
  type QuestionWidget,
  toOptions,
} from "./ask-user.ts";
import { questionKey } from "./question-key.ts";
import { pressOnce, type Sight } from "./question-sight.ts";

const SAY = {
  pick: "Nothing sent: no choice is picked. Click one, press its number, or use the arrow keys, then press Enter.",
  own: "Your own answer: Enter sends it, Esc goes back to the choices.",
  ownEmpty: "Nothing sent: your own answer is empty. Type it, or press Esc for the choices.",
  changed: "Nothing sent: the choice changed at that moment. Look at the one marked now, then press Enter again.",
  back: "Nothing sent: press Esc to go back to the choices, then Enter.",
  several:
    "Nothing sent: a card with several answers cannot be sent as one yet. Pick them, press Esc, then Enter sends them as a message.",
  unknown:
    "Nothing sent: this card does not match the question omo shows. Press Esc, then Enter sends your pick as a message.",
  stood: "Nothing sent: the line to this terminal stood still. Look at the card, then press Enter again.",
  unseen: "Nothing sent: the question was not on the screen yet. Look at the card, then answer it.",
} as const;

/** A paste reaches omo as one input. */
const PASTE = "\u001b[200~";

export interface QuestionKeysHost {
  /** The component omo gives the keyboard to. */
  readonly focused: () => unknown;
  readonly looks: Sight["looks"];
  /** Whether a view has drawn this card. */
  readonly drawn: (cardId: string) => boolean;
  readonly cardOf: (requestId: string) => string | undefined;
  readonly props: (cardId: string) => Record<string, unknown> | undefined;
  readonly mount: (requestId: string, request: Record<string, unknown>) => void;
  readonly answer: (cardId: string, answers: Record<string, unknown>) => void;
  /** Whether a view has drawn the answers given last. */
  readonly shown: () => boolean;
  readonly composed: () => string;
  readonly compose: (text: string) => void;
  /** Shows a line above the composer; an empty one takes it away. */
  readonly say: (text: string) => void;
  /** Says it in omo's own cells as well, for a device that shows those. */
  readonly tell: (text: string) => void;
}

export interface QuestionKeys {
  /** True when the key was dealt with here and must not reach omo. */
  readonly key: (data: string) => boolean;
  /** A choice was picked on the card, on any device. */
  readonly picked: (cardId: string, answers: Record<string, unknown>) => void;
  /** The card's own Submit. */
  readonly submit: (cardId: string, answers: unknown) => void;
  /** Puts the question omo waits on onto the surface, if its card is missing (a page opened after omo asked). */
  readonly showWaiting: () => void;
  readonly asked: (requestId: string, request: Record<string, unknown>) => void;
  readonly closed: (requestId: string) => void;
}

export function questionKeys(host: QuestionKeysHost): QuestionKeys {
  /** The requests that hold the keyboard until they are answered. */
  const blocking = new Set<string>();
  /** The mark is a person's first click on the card: they see it before any frame brings it back. */
  let clicked = false;
  const answer = pressOnce();
  const seen = (cardId: string) => host.looks(host.drawn(cardId));
  /** What stood in the composer before a choice or an own answer took its place there. */
  let draft: { readonly cardId: string; readonly text: string } | undefined;

  const refuse = (why: string): true => {
    host.say(why);
    host.tell(why);
    return true;
  };
  /** The cards whose one question omo's widget was seen to hold. */
  const matched = new Set<string>();
  const lone = (cardId: string, widget: QuestionWidget) => {
    const question = loneQuestion(host.props(cardId)?.["items"]);
    if (question === undefined || !widget.offers(question.choices)) return undefined;
    matched.add(cardId);
    return question;
  };
  const waiting = (cardId: string): QuestionWidget | undefined => {
    const widget = questionWidget(host.focused());
    return widget !== undefined && host.cardOf(widget.requestId) === cardId ? widget : undefined;
  };
  const write = (cardId: string, text: string): void => {
    if (draft?.cardId !== cardId) draft = { cardId, text: host.composed() };
    host.compose(text);
  };
  const putDraftBack = (cardId: string): void => {
    if (draft?.cardId === cardId) host.compose(draft.text);
    draft = undefined;
  };
  /** Marks a choice on the card, and moves omo's own marker there, for a device that shows omo's cells instead. */
  const mark = (cardId: string, answers: Record<string, unknown>): void => {
    clicked = false;
    host.answer(cardId, answers);
    write(cardId, askUserAnswerText(answers));
    host.say("");
    const widget = waiting(cardId);
    const question = widget === undefined ? undefined : lone(cardId, widget);
    if (question !== undefined) widget?.highlight(question.choices.findIndex((each) => each === answers[question.id]));
  };
  const picks = (cardId: string): Record<string, unknown> =>
    (host.props(cardId)?.["answers"] as Record<string, unknown> | undefined) ?? {};
  /** Sends the card's choice; the widget is asked for the very question and choices first. */
  const send = (cardId: string, widget: QuestionWidget, answers: unknown): boolean => {
    toOptions(widget);
    if (!answerQuestionWidget(widget, host.props(cardId)?.["items"], answers)) return false;
    answer.given();
    putDraftBack(cardId);
    host.say("");
    return true;
  };
  /** After a key went to the widget: what is typed there stands in the composer, and no choice stays marked beside it. */
  const showOwnAnswer = (cardId: string, before: string): void => {
    const widget = waiting(cardId);
    if (widget === undefined) return;
    if (widget.focus() === "own-answer") {
      mark(cardId, {});
      write(cardId, widget.ownText() ?? "");
      host.say(SAY.own);
    } else if (before === "own-answer") {
      // Esc empties the field, but omo's draft still holds the text and would report it when the question times out.
      if (widget.focus() === "options") widget.press("\u007f");
      mark(cardId, {});
    }
  };
  const pass = (cardId: string, before: string): false => {
    queueMicrotask(() => showOwnAnswer(cardId, before));
    return false;
  };

  const ownAnswerKey = (cardId: string, widget: QuestionWidget, name: string): boolean => {
    if (name === "up" || name === "down" || name === "tab") return true;
    if (name !== "enter") return pass(cardId, "own-answer");
    const text = widget.ownText();
    if (text === undefined) return refuse(SAY.unknown);
    if (text.trim() === "") return refuse(SAY.ownEmpty);
    // Ctrl+Enter there sends what is typed; Enter alone would first go on to omo's comment line, which nobody sees.
    widget.press("\u001b[13;5u");
    answer.given();
    putDraftBack(cardId);
    host.say("");
    return true;
  };

  const optionsKey = (
    cardId: string,
    widget: QuestionWidget,
    question: { readonly id: string; readonly choices: readonly string[] },
    name: string,
  ): boolean => {
    const { id, choices } = question;
    const at = choices.findIndex((choice) => choice === picks(cardId)[id]);
    switch (name) {
      case "enter":
        if (at < 0) return refuse(SAY.pick);
        if (!clicked && !host.shown()) return refuse(SAY.changed);
        return send(cardId, widget, { [id]: choices[at] }) ? true : refuse(SAY.unknown);
      case "up":
      case "k":
      case "down":
      case "j": {
        const down = name === "down" || name === "j";
        const next = at < 0 ? (down ? 0 : choices.length - 1) : at + (down ? 1 : -1);
        const choice = choices[Math.min(Math.max(next, 0), choices.length - 1)];
        if (choice !== undefined) mark(cardId, { [id]: choice });
        return true;
      }
      case "backspace":
        mark(cardId, {});
        return true;
      case " ": {
        const choice = choices[at < 0 ? widget.highlighted() : at];
        if (at < 0 && choice !== undefined) mark(cardId, { [id]: choice });
        return true;
      }
      // In omo these open its review and comment line, which is not on the card.
      case "c":
      case "tab":
      case "left":
      case "right":
        return true;
      case "escape":
        return false;
      default:
    }
    if (!/^[1-9]$/.test(name)) return pass(cardId, "options");
    // The number stands on the card beside its choice, and omo answers with it at once.
    if (!host.drawn(cardId)) return refuse(SAY.unseen);
    const choice = choices[Number(name) - 1];
    if (choice !== undefined) void send(cardId, widget, { [id]: choice });
    return true;
  };

  /** Nobody draws the card: omo's widget takes the key, and the card follows its marker for a view that comes back. */
  const followWidget = (cardId: string, widget: QuestionWidget): false => {
    const before = widget.highlighted();
    queueMicrotask(() => {
      const question = waiting(cardId) === undefined ? undefined : lone(cardId, widget);
      if (question === undefined || widget.focus() !== "options" || widget.highlighted() === before) return;
      const choice = question.choices[widget.highlighted()];
      mark(cardId, choice === undefined ? {} : { [question.id]: choice });
    });
    return false;
  };

  const waitsOnCard = (): boolean =>
    [...blocking].some((requestId) => {
      const cardId = host.cardOf(requestId);
      return cardId !== undefined && seen(cardId) !== "widget";
    });

  const showWaiting = (): void => {
    const widget = questionWidget(host.focused());
    if (widget !== undefined && host.cardOf(widget.requestId) === undefined)
      host.mount(widget.requestId, widget.request);
  };

  return {
    key: (data) => {
      const name = questionKey(data);
      if (name === "enter" && answer.repeats()) return true;
      if (name !== undefined || data.startsWith(PASTE)) answer.otherKey();
      const focused = host.focused();
      const widget = questionWidget(focused);
      if (name === undefined) {
        // A paste, say: what it adds to an own answer is shown as typed text is.
        const pasted = widget?.focus() === "own-answer" ? host.cardOf(widget.requestId) : undefined;
        return pasted !== undefined && seen(pasted) !== "widget" && pass(pasted, "own-answer");
      }
      if (widget === undefined) {
        // A question holds the keyboard in a widget this side cannot read: Enter there would send what nobody sees.
        return name === "enter" && !isEditor(focused) && waitsOnCard() && refuse(SAY.unknown);
      }
      showWaiting();
      const cardId = host.cardOf(widget.requestId);
      if (cardId === undefined) return name === "enter" && host.looks(false) !== "widget" && refuse(SAY.unknown);
      const by = seen(cardId);
      if (by === "widget") return followWidget(cardId, widget);
      if (by === "doubt" && name === "enter") return refuse(host.drawn(cardId) ? SAY.stood : SAY.unseen);
      const question = lone(cardId, widget);
      if (question === undefined) {
        if (name === "escape") return false;
        if (name !== "enter" && !/^[1-9 ]$/.test(name)) return true;
        return refuse(loneQuestion(host.props(cardId)?.["items"]) === undefined ? SAY.several : SAY.unknown);
      }
      if (widget.focus() === "own-answer") return ownAnswerKey(cardId, widget, name);
      if (widget.focus() === "options") return optionsKey(cardId, widget, question, name);
      return name !== "escape" && (name !== "enter" || refuse(SAY.back));
    },
    picked: (cardId, answers) => {
      const widget = waiting(cardId);
      if (widget !== undefined && lone(cardId, widget) !== undefined) toOptions(widget);
      const first = askUserAnswerText(picks(cardId)) === "";
      mark(cardId, answers);
      clicked = first;
    },
    submit: (cardId, answers) => {
      const widget = waiting(cardId);
      if (widget !== undefined && lone(cardId, widget) !== undefined && send(cardId, widget, answers)) return;
      const text = askUserAnswerText(answers);
      if (text !== "") write(cardId, text);
      if (widget === undefined) return;
      if (text === "") host.say(SAY.pick);
      else host.say(loneQuestion(host.props(cardId)?.["items"]) === undefined ? SAY.several : SAY.unknown);
    },
    showWaiting,
    asked: (requestId, request) => {
      if (request["waitForAnswer"] === true) blocking.add(requestId);
    },
    closed: (requestId) => {
      blocking.delete(requestId);
      host.say("");
      // A lone choice left in the composer would go out as a message with the next Enter. Several picks stay: they are
      // sent that way.
      const cardId = host.cardOf(requestId);
      if (cardId !== undefined && matched.delete(cardId)) putDraftBack(cardId);
      else if (draft?.cardId === cardId) draft = undefined;
    },
  };
}
