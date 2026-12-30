import { expect, test } from "bun:test";
import { isUpdateNotice, isUpdateStatus } from "./update.ts";

test("a refused notice needs its version and reason as text, and a failed install's reason is text when it has one", () => {
  const refused = { kind: "refused", version: "0.2.0", message: "permission denied" };
  const quit = { kind: "not-installed", version: "0.2.0", asked: true };
  const fits = [refused, quit, { ...quit, why: "Windows said no" }];
  const broken = [{ ...refused, message: 5 }, { ...refused, version: null }, { kind: "refused" }, { ...quit, why: 5 }];
  expect(fits.map(isUpdateNotice)).toEqual([true, true, true]);
  expect(broken.map(isUpdateNotice)).toEqual([false, false, false, false]);
});

test("a download without a number and a failure without its words are no status", () => {
  expect(isUpdateStatus({ state: "downloading", version: "0.1.17", percent: 42 })).toBe(true);
  expect(isUpdateStatus({ state: "downloading", version: "0.1.17", percent: "x" })).toBe(false);
  expect(isUpdateStatus({ state: "failed", reason: "stalled" })).toBe(false);
});
