import type { Terminal } from "../__generated__/hc-api.ts";
import { agents, recorded, TRUST } from "./accepting.ts";
import { MemoryApprovalCore } from "./approval-core.ts";

export const TRUST_ON_YES = recorded("trust-folder-on-yes");
const GOES_ON = { status: { app: "claude-code", state: "idle" } } as const;

/**
 * Claude Code asking whether to trust a folder, key by key: ↓ and ↑ move its cursor, Enter chooses the row it stands on,
 * and Esc chooses No wherever it stands.
 * It may draw its window again, each time so many milliseconds after the first drawing and with the cursor put back on Yes
 * or No (`redraws`).
 * It may take no keys right after it has drawn (`settles`: for as many looks), leave out some of them (`skips`, counted
 * from 1), or take them up only so many looks later, one at each (`late`). Its list may wrap around.
 */
export class TrustProgram extends MemoryApprovalCore {
  readonly chosen: string[] = [];
  skips: (nth: number) => boolean = () => false;
  /** Where the cursor is put back to as Enter arrives. */
  atEnter: boolean | undefined;
  redraws: (readonly [ms: number, isOnYes: boolean])[] = [];
  settles = 0;
  late = 0;
  wraps = false;
  /** Runs with every pause between two looks, after the program had its turn. */
  onPause: (nth: number) => void = () => undefined;
  #next: () => void = () => undefined;
  #count = 0;
  #ms = 0;
  #pauses = 0;
  readonly #waiting: string[] = [];
  #isOnYes: boolean;

  constructor(isOnYes = false) {
    super(agents(), isOnYes ? TRUST_ON_YES : TRUST);
    this.#isOnYes = isOnYes;
  }

  /** What stands there once it took a row: at first nothing, as it is quiet while it starts or ends. */
  follow(facts: Partial<Terminal>, screen: string): void {
    this.show({ ...agents(), status: null, status_ms: 2000 }, "");
    this.#next = () => this.show({ ...agents(), status_ms: 3000, ...facts }, screen);
  }

  readonly pause = async (ms: number): Promise<void> => {
    this.#ms += ms;
    const next = this.redraws[0];
    if (next !== undefined && this.#ms >= next[0] && this.chosen.length === 0) {
      this.redraws = this.redraws.slice(1);
      this.#stand(next[1]);
    }
    if (this.chosen.length > 0) this.#next();
    else if (this.settles > 0) this.settles -= 1;
    else if (this.late > 0) this.late -= 1;
    else this.#take(this.#waiting.shift());
    this.#pauses += 1;
    this.onPause(this.#pauses);
  };

  override async keys(address: string, keys: readonly string[]): Promise<void> {
    await super.keys(address, keys);
    const heard = keys.filter(() => !this.skips((this.#count += 1)) && this.settles === 0);
    if (this.late > 0 || this.#waiting.length > 0) this.#waiting.push(...heard);
    else for (const key of heard) this.#take(key);
  }

  #take(key: string | undefined): void {
    if (key === undefined || this.chosen.length > 0) return;
    if (key === "enter" || key === "esc") {
      this.#isOnYes = key === "enter" && (this.atEnter ?? this.#isOnYes);
      this.chosen.push(this.#isOnYes ? "Yes" : "No");
      return this.#isOnYes ? this.follow(GOES_ON, "❯ ") : this.follow({ state: "finished", status: null }, "");
    }
    this.#stand(this.wraps ? !this.#isOnYes : key === "down");
  }

  #stand(isOnYes: boolean): void {
    this.#isOnYes = isOnYes;
    this.show(agents(), isOnYes ? TRUST_ON_YES : TRUST);
  }
}
