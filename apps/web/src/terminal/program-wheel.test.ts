import { afterEach, expect, test } from "bun:test";
import type { WTerm } from "@wterm/react";
import { attachProgramWheel } from "./program-wheel.ts";

/** Chromium's pixels per line on macOS, where a slow notch arrives as 4 px and a quick spin as hundreds. */
const MAC_PIXELS_PER_LINE = 40;

/** Bun has no WheelEvent: this carries the fields the hook reads and copies, as the browser's does. */
class FakeWheelEvent extends Event {
  static readonly DOM_DELTA_PIXEL = 0;
  static readonly DOM_DELTA_LINE = 1;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  constructor(type: string, init: WheelEventInit) {
    super(type, init);
    this.deltaX = init.deltaX ?? 0;
    this.deltaY = init.deltaY ?? 0;
    this.deltaMode = init.deltaMode ?? 0;
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
    this.shiftKey = init.shiftKey ?? false;
    this.altKey = init.altKey ?? false;
    this.ctrlKey = init.ctrlKey ?? false;
    this.metaKey = init.metaKey ?? false;
  }
}

const unmounts: (() => void)[] = [];
const previousWheel = globalThis.WheelEvent;
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  if (previousWheel === undefined) Reflect.deleteProperty(globalThis, "WheelEvent");
  else Object.assign(globalThis, { WheelEvent: previousWheel });
});

interface Wheel {
  /** The wheel events the renderer receives from this one: the event itself first unless it was stopped, then copies. */
  readonly reports: WheelEventInit[];
  readonly prevented: boolean;
}

interface ProgramTerminal {
  /** The device turns the wheel once, at (40, 60): the browser hands the hook's capture listener a trusted event. */
  turn(init: WheelEventInit, trusted?: boolean): Wheel;
}

/**
 * A terminal wired as the terminal view wires it. Bun cannot make an event trusted, so the hook's listener is called
 * with the device's event directly, and what it hands the renderer is recorded where WTerm would receive it.
 */
function wiredTerminal(
  multiplier: number,
  { tracking = 1000, scrolledUp = 0 }: { tracking?: 0 | 1000; scrolledUp?: number } = {},
): ProgramTerminal {
  Object.assign(globalThis, { WheelEvent: FakeWheelEvent });
  let listener: ((event: WheelEvent) => void) | undefined;
  const copies: FakeWheelEvent[] = [];
  const element = {
    scrollHeight: 2000,
    clientHeight: 400,
    scrollTop: 1600 - scrolledUp,
    addEventListener: (_type: string, added: (event: WheelEvent) => void) => {
      listener = added;
    },
    removeEventListener: () => {
      listener = undefined;
    },
    dispatchEvent: (event: FakeWheelEvent) => copies.push(event),
  };
  const bridge = { mouseTracking: () => tracking };
  const wt = { element, bridge } as unknown as Pick<WTerm, "element" | "bridge">;
  unmounts.push(attachProgramWheel(wt, multiplier, MAC_PIXELS_PER_LINE));
  return {
    turn(init, isTrusted = true) {
      copies.length = 0;
      const wheel = { deltaX: 0, deltaY: 0, deltaMode: 0, clientX: 40, clientY: 60, isTrusted, ...init };
      let stopped = false;
      let prevented = false;
      listener?.({
        ...wheel,
        stopImmediatePropagation: () => {
          stopped = true;
        },
        preventDefault: () => {
          prevented = true;
        },
      } as unknown as WheelEvent);
      return { reports: [...(stopped ? [] : [wheel]), ...copies], prevented };
    },
  };
}

test("at 1x a slow notch reaches the program once, as the event itself", () => {
  const wheel = wiredTerminal(1).turn({ deltaY: -4 });
  expect(wheel.reports).toHaveLength(1);
  expect(wheel.reports[0]).not.toBeInstanceOf(FakeWheelEvent);
  expect(wheel.prevented).toBe(false);
});

test("a quick spin is reported as many times as the lines its accelerated delta is worth (#3607)", () => {
  const wheel = wiredTerminal(1).turn({ deltaY: -760, altKey: true });
  expect(wheel.reports).toHaveLength(19);
  expect(
    wheel.reports.every((report) => report.deltaY === -760 && report.clientX === 40 && report.clientY === 60),
  ).toBe(true);
  expect(wheel.reports.every((report) => report.altKey)).toBe(true);
});

test("Scroll sensitivity multiplies the reports and carries fractions to the next notch", () => {
  expect(wiredTerminal(3).turn({ deltaY: 4 }).reports).toHaveLength(3);
  const half = wiredTerminal(0.5);
  const first = half.turn({ deltaY: 4 });
  expect(first.reports).toHaveLength(0);
  expect(first.prevented).toBe(true);
  expect(half.turn({ deltaY: 4 }).reports).toHaveLength(1);
});

test("a fraction is dropped when the wheel turns the other way", () => {
  const half = wiredTerminal(0.5);
  expect(half.turn({ deltaY: -4 }).reports).toHaveLength(0);
  expect(half.turn({ deltaY: 4 }).reports).toHaveLength(0);
  expect(half.turn({ deltaY: 4 }).reports).toHaveLength(1);
});

test("a line or page delta counts as one line", () => {
  expect(wiredTerminal(1).turn({ deltaY: 3, deltaMode: FakeWheelEvent.DOM_DELTA_LINE }).reports).toHaveLength(1);
});

/** The event went on to the renderer as it came, alone and not cancelled. */
const untouched = (wheel: Wheel): void => {
  expect(wheel.reports).toHaveLength(1);
  expect(wheel.prevented).toBe(false);
};

test("wheels WTerm does not report, and the page's own notches, are left alone", () => {
  untouched(wiredTerminal(3, { tracking: 0 }).turn({ deltaY: -760 }));
  untouched(wiredTerminal(3, { scrolledUp: 100 }).turn({ deltaY: -760 }));
  untouched(wiredTerminal(3).turn({ deltaY: -760, shiftKey: true }));
  untouched(wiredTerminal(3).turn({ deltaX: -760, deltaY: -4 }));
  untouched(wiredTerminal(3).turn({ deltaY: -760 }, false));
});
