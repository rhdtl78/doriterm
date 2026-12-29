/**
 * A pending built-in question (issue #4657: it never reached the native composer at all), mirrored as the DSP
 * document's own `questions` kind so the user can see it, and turned back into the composer's text so the
 * documented `typed_message` answer path resolves it when the user sends it: neither the `ask-user:asked` bus event
 * nor the request object it carries has a published type, so every read here is defensive.
 */

export interface AskUserQuestionsNode {
  readonly id: string;
  readonly k: "questions";
  readonly p: Record<string, unknown>;
  readonly c: readonly never[];
}

export function askUserQuestions(request: Record<string, unknown>): Record<string, unknown>[] {
  const raw = request["questions"];
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.filter((each): each is Record<string, unknown> => typeof each === "object" && each !== null);
  }
  return typeof request["question"] === "string" || typeof request["header"] === "string" ? [request] : [];
}

export const askUserRequestId = (value: Record<string, unknown>): string => {
  const id = value["requestId"] ?? value["id"];
  return typeof id === "string" ? id : "";
};

export function askUserQuestionNode(id: string, request: Record<string, unknown>): AskUserQuestionsNode {
  const items = askUserQuestions(request).map((question, index) => {
    const rawId = question["id"];
    const header = typeof question["header"] === "string" ? question["header"] : "";
    const asked = typeof question["question"] === "string" ? question["question"] : "";
    const options = Array.isArray(question["options"]) ? question["options"] : [];
    return {
      id: typeof rawId === "string" && rawId !== "" ? rawId : `q${index}`,
      prompt: [header, asked].filter((part) => part !== "").join(" — "),
      choices: options
        .filter((option): option is Record<string, unknown> => typeof option === "object" && option !== null)
        .map((option) => {
          const label = typeof option["label"] === "string" ? option["label"] : "";
          return {
            value: label,
            label,
            detail: typeof option["description"] === "string" ? option["description"] : undefined,
          };
        })
        .filter((choice) => choice.value !== ""),
      multi: question["multiSelect"] === true,
    };
  });
  return {
    id,
    k: "questions",
    // No hint string here: Questions in kinds-chat.tsx only renders p["hint"] for variant "inline", not "list".
    p: { items, variant: "list" },
    c: [],
  };
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;

interface LoneQuestion {
  readonly id: string;
  readonly choices: readonly string[];
}

/** The one question of a card that omo's widget answers on a digit: exactly one, and single-select. */
export function loneQuestion(items: unknown): LoneQuestion | undefined {
  if (!Array.isArray(items) || items.length !== 1) return undefined;
  const item = asRecord(items[0]);
  if (item === undefined || item["multi"] === true || typeof item["id"] !== "string") return undefined;
  const offered: unknown[] = Array.isArray(item["choices"]) ? item["choices"] : [];
  return {
    id: item["id"],
    choices: offered.flatMap((choice) => {
      const value = asRecord(choice)?.["value"];
      return typeof value === "string" ? [value] : [];
    }),
  };
}

/**
 * The key that answers omo's own question widget the way a person does: the choice's number, which submits a lone
 * question at once. Undefined unless the card is one single-select question answered with one of its first nine
 * choices: with several questions the digit also moves on, so the next Enter would pick an answer nobody chose.
 */
export function askUserWidgetKeys(items: unknown, answers: unknown): string[] | undefined {
  const question = loneQuestion(items);
  const given = asRecord(answers);
  if (question === undefined || given === undefined) return undefined;
  const index = question.choices.findIndex((choice) => choice === given[question.id]);
  return index >= 0 && index <= 8 ? [String(index + 1)] : undefined;
}

/** omo's own question widget, as far as this side needs it. */
export interface QuestionWidget {
  readonly requestId: string;
  readonly request: Record<string, unknown>;
  /** Where the keys go in it: `options`, `own-answer` or `submit` (the review with the comment line). */
  readonly focus: () => unknown;
  /** The own answer as it is typed; undefined when it cannot be read. */
  readonly ownText: () => string | undefined;
  /** The row omo's own marker stands on. */
  readonly highlighted: () => number;
  /** Moves that marker, and nothing else; an index below zero leaves it where it is. */
  readonly highlight: (index: number) => void;
  /** Whether it asks one question with exactly these choices in this order. */
  readonly offers: (choices: readonly string[]) => boolean;
  readonly press: (key: string) => void;
}

/**
 * omo's question widget, if that is what `component` is. omo publishes no API for this, so the widget's own fields are
 * read, and anything missing counts as another component.
 */
export function questionWidget(component: unknown): QuestionWidget | undefined {
  const widget = asRecord(component);
  if (typeof widget?.["openOwnAnswer"] !== "function" || typeof widget["clickOption"] !== "function") return undefined;
  const state = asRecord(widget["state"]);
  const request = asRecord(state?.["request"]);
  const requestId = request?.["requestId"];
  const handleInput = widget["handleInput"];
  if (state === undefined || request === undefined || typeof requestId !== "string") return undefined;
  if (typeof handleInput !== "function") return undefined;
  const press = (key: string): void => void handleInput.call(widget, key);
  const highlighted = (): number => (typeof state["highlightIndex"] === "number" ? state["highlightIndex"] : 0);
  return {
    requestId,
    request,
    focus: () => state["focus"],
    highlighted,
    highlight: (index) => {
      if (index < 0 || state["focus"] !== "options") return;
      const steps = index - highlighted();
      for (let step = 0; step < Math.abs(steps); step += 1) press(steps > 0 ? "j" : "k");
    },
    ownText: () => {
      const input = asRecord(widget["ownAnswerInput"]);
      const read = input?.["getValue"];
      const text: unknown = typeof read === "function" ? read.call(input) : undefined;
      return typeof text === "string" ? text : undefined;
    },
    offers: (choices) => {
      const questions = request["questions"];
      if (!Array.isArray(questions) || questions.length !== 1) return false;
      const options = asRecord(questions[0])?.["options"];
      return (
        Array.isArray(options) &&
        options.length === choices.length &&
        options.every((option, index) => asRecord(option)?.["label"] === choices[index])
      );
    },
    press,
  };
}

/** Presses the answer's key in the widget when it stands at exactly the card's choices; false leaves it untyped. */
export function answerQuestionWidget(widget: QuestionWidget, items: unknown, answers: unknown): boolean {
  const keys = askUserWidgetKeys(items, answers);
  const choices = loneQuestion(items)?.choices;
  if (keys === undefined || choices === undefined) return false;
  if (widget.focus() !== "options" || !widget.offers(choices)) return false;
  for (const key of keys) widget.press(key);
  return true;
}

/** The text a picked answer becomes in the composer: the user reviews it, then Enter sends it as the answer. */
export function askUserAnswerText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter((each): each is string => typeof each === "string").join(", ");
  if (typeof value !== "object" || value === null) return "";
  return Object.values(value as Record<string, unknown>)
    .flatMap((each) => (Array.isArray(each) ? each : [each]))
    .filter((each): each is string => typeof each === "string")
    .join(", ");
}

/** The key that leads from a place in the widget back to its options. */
const WAY_BACK: ReadonlyMap<unknown, string> = new Map([
  ["own-answer", "\u001b"],
  ["submit", "\u001b[Z"],
]);

/** Takes the widget back to its options with nothing selected or typed in it. */
export const toOptions = (widget: QuestionWidget): void => {
  const back = WAY_BACK.get(widget.focus());
  if (back === undefined) return;
  widget.press(back);
  if (widget.focus() === "options") widget.press("\u007f");
};

/** Whether the keyboard is in omo's composer, whose text everybody sees. */
export const isEditor = (component: unknown): boolean =>
  typeof component === "object" && component !== null && typeof Reflect.get(component, "getText") === "function";
