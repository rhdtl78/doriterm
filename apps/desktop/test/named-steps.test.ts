import { expect, test } from "bun:test";
import { namedSteps } from "./named-steps.ts";

const never = (): Promise<never> => Promise.withResolvers<never>().promise;

test("a step that never ends is named, with the steps before it and what is known; a clean-up after it has its own time", async () => {
  const { step, allow } = namedSteps(20, () => "the host's log");
  expect(await step("the first", Promise.resolve(1))).toBe(1);
  await expect(step("the second", never())).rejects.toThrow(
    /^still waiting after \d+ ms for the second; before it: the first \d+ ms\nthe host's log$/,
  );
  allow(20);
  expect(await step("the clean-up", Promise.resolve(2))).toBe(2);
});

test("a step that fails keeps its own error", async () => {
  const { step } = namedSteps(1000, () => "");
  await expect(step("the first", Promise.reject(new Error("refused")))).rejects.toThrow("refused");
});
