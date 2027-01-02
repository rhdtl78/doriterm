import { afterEach, expect, jest, test } from "bun:test";
import { publishMeshStatusOnCore } from "./status-publisher.ts";

afterEach(() => jest.useRealTimers());

test("a stop while a tick runs leaves no timer that asks for the next one (#5583)", async () => {
  jest.useFakeTimers();
  const publisher = publishMeshStatusOnCore(
    { hc: "/nowhere/hc", session: "none", env: {} } as unknown as Parameters<typeof publishMeshStatusOnCore>[0],
    () => undefined,
    "me",
    () => undefined,
    () => {
      throw new Error("no core in this test");
    },
  );
  const running = publisher.settled();
  await publisher.stop();
  await running;
  // The tick's own end asks for the next one just after it settles.
  await Promise.resolve();
  await Promise.resolve();
  expect(jest.getTimerCount()).toBe(0);
});
