import { expect, test } from "bun:test";
import { type Accepted, faults, type Outcome } from "./input-verdict.ts";

const GIVEN = ["a", "b", "key"];
const outcome = (arrived: readonly string[], told: readonly string[] = [], works = true): Outcome => ({
  arrived: new Map([...new Set(arrived)].map((part) => [part, arrived.filter((each) => each === part).length])),
  told,
  works,
});
const whole = outcome(GIVEN);
const TOLD = ["Typed input may not have arrived"];
const reason: Accepted = { published: "v1", row: "row", reason: "older than 10 s" };

test("a build that delivers what the published one does passes, and so does one that delivers more", () => {
  expect(faults(GIVEN, whole, whole, undefined)).toEqual([]);
  expect(faults(GIVEN, outcome(["a"], TOLD), whole, undefined)).toEqual([]);
});

test("a refusal that is told is no loss where the published build does not deliver either", () => {
  expect(faults(GIVEN, outcome(["a", "b"], TOLD), outcome(["a", "b"], TOLD), undefined)).toEqual([]);
});

test("a refusal that is told where the published build delivers is a difference, until a person accepts it", () => {
  const next = outcome(["a", "b"], TOLD);
  expect(faults(GIVEN, whole, next, undefined)).toEqual(["told as not sent, where the published build delivers: key"]);
  expect(faults(GIVEN, whole, next, reason)).toEqual([]);
});

test("nothing accepts a loss without a word, something that arrives twice, or a terminal that takes no keys", () => {
  expect(faults(GIVEN, whole, outcome(["a", "b"]), reason)).toEqual(["lost without a notice: key"]);
  // Lost in the published build as well: still nothing a person is left to find out alone.
  expect(faults(GIVEN, outcome(["a", "b"]), outcome(["a", "b"]), reason)).toEqual(["lost without a notice: key"]);
  expect(faults(GIVEN, whole, outcome([...GIVEN, "a"], TOLD), reason)).toEqual(["arrived more than once: a"]);
  expect(faults(GIVEN, whole, outcome(GIVEN, [], false), reason)).toEqual(["the terminal takes no keys afterwards"]);
});
