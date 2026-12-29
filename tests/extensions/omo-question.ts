/**
 * omo's question widget as its keys work in the released omo 5.1.195 (engine 2026.12.26-5, `ask-user-question-keys.ts` and
 * `ask-user-question-state.ts`), reduced to what decides the answer omo receives. omo's own code cannot be imported here.
 */
export interface OmoAsked {
  readonly requestId: string;
  readonly waitForAnswer?: boolean;
  readonly questions: readonly {
    readonly id: string;
    readonly question: string;
    readonly options: readonly { readonly label: string }[];
    readonly multiSelect?: boolean;
  }[];
}

export class OmoQuestion {
  readonly state: { focus: string; request: OmoAsked; activeIndex: number; highlightIndex: number };
  readonly ownAnswerInput = { text: "", getValue: (): string => this.ownAnswerInput.text };
  readonly #selected = new Map<string, readonly string[]>();
  readonly #texts = new Map<string, string>();
  #comment = "";
  #partial = false;
  /** What omo tells the agent; undefined while the question waits. */
  received: string | undefined;

  constructor(request: OmoAsked) {
    this.state = { focus: "options", request, activeIndex: 0, highlightIndex: 0 };
  }

  readonly clickOption = (): void => {};
  readonly openOwnAnswer = (text = ""): void => {
    this.state.focus = "own-answer";
    this.ownAnswerInput.text = text;
  };

  get #question(): OmoAsked["questions"][number] {
    const question = this.state.request.questions[this.state.activeIndex];
    if (question === undefined) throw new Error("no active question");
    return question;
  }

  /** The answers so far, as an answer, a cancel after part of it, or a timeout reports them. */
  draft(): string {
    const given = this.state.request.questions.flatMap(({ id }) => {
      const text = this.#selected.get(id)?.join("+") || this.#texts.get(id);
      return text === undefined ? [] : [`${id}=${text}`];
    });
    return [...given, ...(this.#comment === "" ? [] : [`comment=${this.#comment}`])].join(" ");
  }

  #submit(): void {
    if (this.draft() === "" && !this.#partial) this.#partial = true;
    else this.received = this.draft() || "(no answer)";
  }

  #show(index: number): void {
    const { questions } = this.state.request;
    this.state.highlightIndex = 0;
    this.state.focus = index >= questions.length ? "submit" : "options";
    if (index < questions.length) this.state.activeIndex = Math.max(index, 0);
  }

  #select(index: number): void {
    const { id, options, multiSelect } = this.#question;
    const label = options[index]?.label;
    if (label === undefined) return;
    const now = this.#selected.get(id) ?? [];
    const toggled = now.includes(label) ? now.filter((each) => each !== label) : [...now, label];
    this.#selected.set(id, multiSelect === true ? toggled : [label]);
  }

  #next(): void {
    if (this.#question.multiSelect === true) return;
    if (this.state.request.questions.length === 1) this.#submit();
    else this.#show(this.state.activeIndex + 1);
  }

  #ownAnswer(): void {
    const { id, multiSelect } = this.#question;
    const text = this.ownAnswerInput.text.trim();
    this.ownAnswerInput.text = "";
    if (text === "") return;
    if (multiSelect !== true) this.#selected.delete(id);
    this.#texts.set(id, text);
  }

  handleInput(key: string): void {
    if (this.received !== undefined) throw new Error("a key after the answer");
    const enter = key === "\r";
    const sendAll = key === "\u001b[13;5u";
    if (this.state.focus === "own-answer") {
      if (sendAll) {
        this.#ownAnswer();
        this.#submit();
      } else if (enter) {
        this.#ownAnswer();
        this.#show(this.state.activeIndex + 1);
      } else if (key === "\u001b") {
        this.ownAnswerInput.text = "";
        this.state.focus = "options";
      } else if (key === "\u007f") this.ownAnswerInput.text = this.ownAnswerInput.text.slice(0, -1);
      else this.ownAnswerInput.text += key;
      return;
    }
    if (this.state.focus === "submit") {
      if (enter || sendAll) this.#submit();
      else if (key === "\u001b[Z") this.#show(this.state.request.questions.length - 1);
      else if (key === "\u001b") this.state.focus = "options";
      else this.#comment += key;
      return;
    }
    const { options, id } = this.#question;
    const at = this.state.highlightIndex;
    if (sendAll) this.#submit();
    else if (key === "\u001b") this.received = `cancelled ${this.draft()}`.trim();
    else if (key === "\t" || key === "c") this.#show(this.state.request.questions.length);
    else if (key === "\u001b[A" || key === "k") this.state.highlightIndex = Math.max(at - 1, 0);
    else if (key === "\u001b[B" || key === "j") this.state.highlightIndex = Math.min(at + 1, options.length);
    else if (key === "\u007f") {
      this.#selected.delete(id);
      this.#texts.delete(id);
    } else if (/^[1-9]$/.test(key)) {
      if (options[Number(key) - 1] === undefined) return;
      this.#select(Number(key) - 1);
      this.#next();
    } else if ((enter || key === " ") && at === options.length) this.openOwnAnswer();
    else if (enter || key === " ") {
      this.#select(at);
      if (enter) this.#next();
    } else this.openOwnAnswer(key);
  }
}
