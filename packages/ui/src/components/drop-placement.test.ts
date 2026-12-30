import { expect, test } from "bun:test";
import { placement, rowPlacement } from "./drop-placement.ts";

const slots = [0, 1, 2].map((at) => ({ left: at * 100, width: 100, top: at * 30, height: 30 }));
/** The first of three is on its way to the last place. */
const drag = { id: "a", from: 0, to: 2, offset: 57, slots, gap: 4 };
const names = ["a", "b", "c"];

test.each([
  ["tabs", placement, 104],
  ["rows", rowPlacement, 34],
] as const)("%s: the dragged one follows the pointer, and those it passed make room", (_what, place, step) => {
  expect(names.map((id, index) => place(id, index, drag, null).offset)).toEqual([57, -step, -step]);
});

test.each([
  ["tabs", placement],
  ["rows", rowPlacement],
] as const)("%s: a dropped one is drawn where it was let go, then in its slot", (_what, place) => {
  expect(place("a", 2, null, { id: "a", offset: 31, running: false }).offset).toBe(31);
  expect(place("a", 2, null, { id: "a", offset: 31, running: true }).offset).toBe(0);
  expect(place("b", 0, null, { id: "a", offset: 31, running: false }).offset).toBe(0);
});
