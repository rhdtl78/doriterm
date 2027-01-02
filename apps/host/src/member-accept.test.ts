import { AcceptRefused } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import { answerOf, framed, rpc } from "./testing/member-rig.ts";

const nobody = async (): Promise<never> => {
  throw new Error("an accept is not judged as plain keys");
};
describe("an accept from another machine", () => {
  const MARK = { labels: ["Yes"], prompt: "1.1.0", asked: "2" };
  const accept = (id: number, params: object) =>
    rpc({ id, method: "terminal.keys", params: { terminal: "t3", keys: ["down", "enter"], accept: MARK, ...params } });

  test("goes in whole and without its mark, once this host judged it", async () => {
    const judged: unknown[] = [];
    const { link, sent, got } = await framed(nobody, undefined, async (...given) => void judged.push(given));
    await link.send(accept(1, {}));
    await link.send(
      rpc({ id: 2, method: "terminal.send", params: { terminal: "t3", text: "hi", force: true, accept: MARK } }),
    );
    expect(judged).toEqual([
      ["t3", MARK, { keys: ["down", "enter"] }],
      ["t3", MARK, "hi"],
    ]);
    const out = sent();
    expect(out).toContain('"params":{"terminal":"t3","keys":["down","enter"]}');
    expect(out).toContain('"params":{"terminal":"t3","text":"hi","force":true}');
    expect(got()).toEqual([]);
  });

  test("that is refused never reaches the core, and its caller is told why", async () => {
    let error = new Error("the core does not answer");
    const { link, sent, got } = await framed(nobody, undefined, async () => {
      throw error;
    });
    await link.send(accept(1, {}));
    error = new AcceptRefused("person_only", "a person's");
    await link.send(accept(2, {}));
    error = new AcceptRefused("not_open", "it changed");
    await link.send(accept(3, {}));
    expect(sent()).toBe("");
    expect(got().map((bytes) => Reflect.get(Object(answerOf(bytes)), "error"))).toEqual([
      { code: -32000, message: "the core does not answer", data: { kind: "unread", pressed: 0 } },
      { code: -32000, message: "a person's", data: { kind: "person_only", pressed: 0 } },
      { code: -32000, message: "it changed", data: { kind: "not_open", pressed: 0 } },
    ]);
  });

  test("that is refused stands in the log by its code alone", async () => {
    const { link, logs } = await framed(nobody, undefined, async () => {
      throw new AcceptRefused("person_only", "words from the screen");
    });
    await link.send(accept(1, {}));
    expect(logs).toEqual(['refused an accept from another machine for "t3": person_only']);
  });

  test("is judged by what its method types, and nothing else of the call goes on", async () => {
    const judged: unknown[] = [];
    const { link, sent } = await framed(nobody, undefined, async (...given) => void judged.push(given[2]));
    const more = { caller: "box/t1", wait: true, if: "idle", data: "x" };
    const params = { terminal: "t3", keys: ["enter"], text: "anything", accept: MARK, ...more };
    await link.send(rpc({ id: 1, method: "terminal.send", params }));
    await link.send(rpc({ id: 2, method: "terminal.keys", params }));
    expect(judged).toEqual(["anything", { keys: ["enter"] }]);
    const out = sent();
    expect(out).toContain('"id":1,"method":"terminal.send","params":{"terminal":"t3","text":"anything","force":true}}');
    expect(out).toContain('"id":2,"method":"terminal.keys","params":{"terminal":"t3","keys":["enter"]}}');
  });

  test.each([
    ["terminal.send", { keys: ["enter"] }],
    ["terminal.send", { keys: ["enter"], text: 1 }],
    ["terminal.keys", { text: "anything" }],
    ["terminal.interrupt", { keys: ["enter"] }],
    ["terminal.run", { argv: ["claude"], keys: ["enter"] }],
    ["terminal.paste", { keys: ["enter"], text: "anything" }],
  ])("on %s with %j types nothing it could judge, and is not read", async (method, params) => {
    const judged: unknown[] = [];
    const { link, sent, got } = await framed(nobody, undefined, async (...given) => void judged.push(given));
    await link.send(rpc({ id: 1, method, params: { terminal: "t3", accept: MARK, ...params } }));
    expect([sent(), judged]).toEqual(["", []]);
    expect(got().map(answerOf)).toEqual([
      expect.objectContaining({ error: expect.objectContaining({ code: -32600 }) }),
    ]);
  });

  test.each([true, "Yes", null, {}, { labels: "Yes", prompt: "1", asked: "2" }, { labels: ["Yes"], prompt: "1" }])(
    "with %j for a mark is not read",
    async (mark) => {
      const { link, sent, got } = await framed(async () => false);
      await link.send(accept(1, { accept: mark }));
      expect(sent()).toBe("");
      expect(got().map(answerOf)).toEqual([
        expect.objectContaining({ error: expect.objectContaining({ code: -32600 }) }),
      ]);
    },
  );
});
