import { expect, test } from "bun:test";
import { coreLook, LOOK_TIMEOUT_MS } from "./core-look.ts";
import { AnsweringCore, type Reply } from "./testing/answering-core.ts";

const silent = (): Promise<never> => new Promise(() => undefined);
const lookAt = (replies: Readonly<Record<string, Reply>> | undefined) =>
  coreLook({ hc: "hc" }, () => Object.assign(new AnsweringCore(replies), { pid: 1, kill: () => undefined }));

test.each([
  ["to the look", { "terminal.get": silent, "terminal.read": silent }],
  ["at all", undefined],
])("a core that does not answer %s ends it after two seconds", async (_, replies) => {
  expect(LOOK_TIMEOUT_MS).toBe(2_000);
  const look = lookAt(replies);
  const started = performance.now();
  const ended = await Promise.allSettled([look.asksPerson("t3"), look.press({ terminal: "t3", keys: ["up"] })]);
  expect(ended.map((each) => each.status === "rejected" && String(each.reason))).toEqual([
    expect.stringContaining("no answer within 2000 ms"),
    expect.stringContaining("no answer within 2000 ms"),
  ]);
  expect(performance.now() - started).toBeGreaterThanOrEqual(LOOK_TIMEOUT_MS - 50);
  await look.stop();
});
