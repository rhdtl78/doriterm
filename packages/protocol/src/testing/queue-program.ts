import { agents, BASH, recorded } from "./accepting.ts";
import { MemoryApprovalCore } from "./approval-core.ts";

/** The question that comes after {@link BASH}, asked by the same program. */
export const NEXT_QUESTION = recorded("bash-2lines-no-phone-yet");
const ROW = /^ (❯| ) (\d)\. /;

/**
 * Claude Code asking for one command and then for another. It reads its keys in the order they came: an arrow moves its
 * cursor, a number answers. While it is `busy` they wait; `drops` says which of them, from 1, it reads and does nothing on.
 */
export class QueueProgram extends MemoryApprovalCore {
  /** What answered the first question and what the second, by the keys taken. */
  readonly answers: [string[], string[]] = [[], []];
  busy = false;
  drops: (nth: number) => boolean = () => false;
  #at: 0 | 1 = 0;
  #cursor = 1;
  #count = 0;
  #queue: string[] = [];

  constructor() {
    super(agents(), BASH);
  }

  wake(): void {
    this.busy = false;
    for (const key of this.#queue.splice(0)) this.#take(key);
  }

  override async keys(address: string, keys: readonly string[]): Promise<void> {
    await super.keys(address, keys);
    this.#queue.push(...keys);
    if (!this.busy) this.wake();
  }

  #take(key: string): void {
    this.#count += 1;
    if (this.drops(this.#count)) return;
    if (key === "up" || key === "down")
      this.#cursor = Math.min(3, Math.max(1, this.#cursor + (key === "down" ? 1 : -1)));
    else {
      this.answers[this.#at].push(key);
      if (this.#at === 1)
        return this.show({ ...agents({ app: "claude-code", state: "working" }), status_ms: 3000 }, "✻ Working");
      this.#at = 1;
      this.#cursor = 1;
    }
    this.#draw();
  }

  #draw(): void {
    const lines = (this.#at === 0 ? BASH : NEXT_QUESTION).split("\n").map((line) => {
      const row = ROW.exec(line);
      return row === null ? line : ` ${row[2] === String(this.#cursor) ? "❯" : " "} ${line.slice(3)}`;
    });
    this.show({ ...agents(), status_ms: this.#at === 0 ? 1000 : 2000 }, lines.join("\n"));
  }
}
