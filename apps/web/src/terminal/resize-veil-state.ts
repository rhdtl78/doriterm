import { ShowGate, type ShowTiming } from "@doriface/ui";
import { Listeners } from "../storage/listeners.ts";

/** A networked terminal's grid held through a move shows the veil after 120 ms, so a quick nudge never flashes it. */
const VEIL_TIMING: ShowTiming = { delayMs: 120, minMs: 0 };

/** Whether the veil over a held grid is up: grid-hold.ts holds and settles it, the view draws it. */
export class ResizeVeilState {
  #shown = false;
  readonly #listeners = new Listeners();
  readonly #gate = new ShowGate(VEIL_TIMING, (shown) => {
    this.#shown = shown;
    this.#listeners.notify();
  });

  /** The grid is held (true), or the hold has settled (false): the veil goes at once, or never shows. */
  held(on: boolean): void {
    this.#gate.set(on);
  }

  readonly shown = (): boolean => this.#shown;

  readonly subscribe = this.#listeners.subscribe;
}
