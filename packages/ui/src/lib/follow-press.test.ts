import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "bun:test";
import type { PointerEvent as ReactPointerEvent } from "react";
import { followPress } from "./follow-press.ts";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const pointer = (type: string, clientX: number, over: PointerEventInit = {}) =>
  new PointerEvent(type, { pointerId: 1, clientX, clientY: 0, ...over });

/** Presses at 0,0 and notes what the press tells, in order. */
function press(pointerType: "mouse" | "touch", hold: boolean) {
  const told: string[] = [];
  const stop = followPress(pointer("pointerdown", 0, { pointerType }) as unknown as ReactPointerEvent<HTMLElement>, {
    hold,
    onLift: () => told.push("lift"),
    onMove: ({ clientX }) => told.push(`move ${clientX}`),
    onDrop: ({ clientX }) => told.push(`drop ${clientX}`),
    onHoldRelease: () => told.push("hold released"),
    onCancel: () => told.push("cancel"),
    onEnd: () => told.push("end"),
  });
  return { told, stop };
}
const send = (...events: Event[]) => events.forEach((event) => window.dispatchEvent(event));
const escape = () => new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
/** Whether a finger that moves now scrolls. */
const scrolls = () => {
  const event = new Event("touchmove", { cancelable: true });
  window.dispatchEvent(event);
  return !event.defaultPrevented;
};

test("a press that travels 4 px is a drag from there on; one that travels less is a click", () => {
  const drag = press("mouse", true);
  send(pointer("pointermove", 3), pointer("pointermove", 4), pointer("pointermove", 2), pointer("pointerup", 2));
  expect(drag.told).toEqual(["move 4", "move 2", "drop 2", "end"]);
  const click = press("mouse", true);
  send(pointer("pointermove", 3), pointer("pointerup", 3));
  expect(click.told).toEqual(["end"]);
});

test("a touch has to be held before it drags: a swipe that comes first scrolls and ends the press", () => {
  const swipe = press("touch", true);
  send(pointer("pointermove", 9));
  jest.advanceTimersByTime(300);
  send(pointer("pointermove", 20), pointer("pointerup", 20));
  expect(swipe.told).toEqual(["end"]);
  const held = press("touch", true);
  jest.advanceTimersByTime(300);
  send(pointer("pointermove", 20), pointer("pointerup", 20));
  expect(held.told).toEqual(["lift", "move 20", "drop 20", "end"]);
});

test("a held touch let go where it was says so once the press is over", () => {
  const { told } = press("touch", true);
  jest.advanceTimersByTime(300);
  send(pointer("pointerup", 0));
  expect(told).toEqual(["lift", "end", "hold released"]);
});

test("a touch scrolls until the press can drag", () => {
  const held = press("touch", true);
  expect(scrolls()).toBe(true);
  jest.advanceTimersByTime(300);
  expect(scrolls()).toBe(false);
  held.stop();
  press("touch", false);
  expect(scrolls()).toBe(true);
  send(pointer("pointermove", 4));
  expect(scrolls()).toBe(false);
  send(pointer("pointerup", 4));
});

test("Escape cancels a drag and goes no further; before the drag it is the page's", () => {
  const { told } = press("mouse", true);
  const early = escape();
  send(early, pointer("pointermove", 4));
  expect(early.defaultPrevented).toBe(false);
  const late = escape();
  send(late, pointer("pointerup", 4));
  expect(late.defaultPrevented).toBe(true);
  expect(told).toEqual(["move 4", "cancel", "end"]);
});

test.each([
  ["a lost pointer", () => pointer("pointercancel", 0), ["move 4", "cancel", "end"]],
  ["a lost window", () => new Event("blur"), ["move 4", "cancel", "end"]],
  ["another pointer", () => pointer("pointerup", 0, { pointerId: 2 }), ["move 4"]],
])("%s while dragging", (_, event, said) => {
  const { told, stop } = press("mouse", true);
  send(pointer("pointermove", 4), event());
  expect(told).toEqual(said);
  stop();
});

test("a stopped press ends once and hears nothing more", () => {
  const { told, stop } = press("touch", true);
  stop();
  stop();
  jest.advanceTimersByTime(300);
  send(pointer("pointermove", 20), pointer("pointerup", 20));
  expect(told).toEqual(["end"]);
});
