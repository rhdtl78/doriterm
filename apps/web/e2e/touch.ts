import type { CDPSession, Page } from "@playwright/test";

export interface TouchPoint {
  readonly x: number;
  readonly y: number;
}

type TouchInput = "touchStart" | "touchMove" | "touchEnd" | "touchCancel";

/**
 * A finger, through the browser's own input pipeline: Chromium turns these into pointer events with pointerType
 * "touch", which a mouse cannot produce and which is what the terminal's held press listens for (#195). Playwright has
 * no such pipeline for WebKit beyond a tap: there the page is given the same events by script (scriptedTouch).
 */
export class Touch {
  readonly #page: Page;
  readonly #client: CDPSession | null;

  private constructor(page: Page, client: CDPSession | null) {
    this.#page = page;
    this.#client = client;
  }

  static async on(page: Page): Promise<Touch> {
    const chromium = page.context().browser()?.browserType().name() === "chromium";
    return new Touch(page, chromium ? await page.context().newCDPSession(page) : null);
  }

  async down(at: TouchPoint): Promise<void> {
    await this.#send("touchStart", [at]);
  }

  async move(at: TouchPoint): Promise<void> {
    await this.#send("touchMove", [at]);
  }

  /** Moves in `steps` even steps, as a scroll or a drag does, ending at `at`. */
  async drag(from: TouchPoint, at: TouchPoint, steps = 6): Promise<void> {
    for (let step = 1; step <= steps; step++) {
      // oxlint-disable-next-line no-await-in-loop -- each move lands after the last, as a finger's does
      await this.move({
        x: from.x + ((at.x - from.x) * step) / steps,
        y: from.y + ((at.y - from.y) * step) / steps,
      });
    }
  }

  async up(at: TouchPoint): Promise<void> {
    await this.#send("touchEnd", [at]);
  }

  async tap(at: TouchPoint): Promise<void> {
    if (this.#client === null) return this.#page.touchscreen.tap(at.x, at.y);
    await this.down(at);
    await this.up(at);
  }

  async #send(type: TouchInput, points: readonly TouchPoint[]): Promise<void> {
    if (this.#client === null) return this.#page.evaluate(scriptedTouch, { type, at: points[0] });
    await this.#client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(({ x, y }) => ({ x, y })),
    });
  }
}

/**
 * One step of a single finger, as the pointer and touch events a phone sends, on the element it came down on. A move no
 * listener cancels pans the nearest scroller by script, without the browser's own fling.
 */
function scriptedTouch({ type, at }: { readonly type: TouchInput; readonly at: TouchPoint | undefined }): void {
  const held = window as Window & { scriptedFinger?: { target: Element; y: number } };
  if (at === undefined) return;
  if (type === "touchStart") {
    const target = document.elementFromPoint(at.x, at.y);
    if (target === null) return;
    held.scriptedFinger = { target, y: at.y };
  }
  const finger = held.scriptedFinger;
  if (finger === undefined) return;
  const { target } = finger;
  const point = { clientX: at.x, clientY: at.y };
  const over = type === "touchEnd" || type === "touchCancel";
  const names = {
    touchStart: "pointerdown",
    touchMove: "pointermove",
    touchEnd: "pointerup",
    touchCancel: "pointercancel",
  };
  const shared = { ...point, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(
    new PointerEvent(names[type], { ...shared, pointerId: 2, pointerType: "touch", isPrimary: true }),
  );
  const touch = new Event(type.toLowerCase(), { bubbles: true, cancelable: true, composed: true });
  const touches = [{ ...point, identifier: 1, target }];
  Object.defineProperties(touch, { touches: { value: over ? [] : touches }, changedTouches: { value: touches } });
  const free = target.dispatchEvent(touch);
  if (type === "touchMove" && free) {
    let scroller: Element | null = target;
    while (scroller !== null && scroller.scrollHeight <= scroller.clientHeight) scroller = scroller.parentElement;
    if (scroller !== null) scroller.scrollTop -= at.y - finger.y;
  }
  finger.y = at.y;
  if (over) delete held.scriptedFinger;
}
