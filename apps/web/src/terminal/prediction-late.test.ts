import { describe, expect, test } from "bun:test";
import { confirmed, type Harness, harness, judgements } from "./testing/prediction-harness.ts";

const EXPIRY = 1000;
const texts = (h: Harness): string[] => h.predictor.visible().map((cell) => cell.text);
const type = (h: Harness, keys: string) => [...keys].map((key) => h.predictor.typed(key, "key"));

/** `l` echoed at column 0, then `keys` sent into a stall that outlasts their expiry. */
function stalled(keys: string): Harness {
  const h = harness();
  confirmed(h);
  type(h, keys);
  h.clock.now += EXPIRY;
  h.predictor.tick(h.clock.now);
  return h;
}

describe("keys typed while earlier ones are still unanswered after their expiry (#5727)", () => {
  test("they go on behind the keys already sent, undrawn until all of those show", () => {
    const h = stalled("abc");
    expect(judgements(h)).toEqual(["reset:expired"]);
    expect(h.screen.cursor()).toEqual({ row: 0, col: 1 });
    expect(type(h, "de")).toMatchObject([{ cell: { row: 0, col: 4 } }, { cell: { row: 0, col: 5 } }]);
    h.hostEchoes("ab");
    expect(texts(h)).toEqual([]);
    h.hostEchoes("cd");
    expect(texts(h)).toEqual(["e"]);
    h.hostEchoes("e");
    expect([texts(h), judgements(h)]).toEqual([[], ["reset:expired"]]);
  });

  test("keys that expire during the same stall are waited for too, and nothing more is judged", () => {
    const h = stalled("ab");
    type(h, "cd");
    h.clock.now += EXPIRY;
    h.predictor.tick(h.clock.now);
    expect(type(h, "e")).toMatchObject([{ cell: { row: 0, col: 5 } }]);
    h.hostEchoes("abcde");
    type(h, "f");
    expect([texts(h), judgements(h)]).toEqual([["f"], ["reset:expired"]]);
  });

  test("a space among them counts as answered only once the cursor is past it", () => {
    const h = stalled("a ");
    h.hostEchoes("a");
    expect(type(h, "b")).toMatchObject([{ cell: { row: 0, col: 3 } }]);
    h.hostEchoes(" ");
    type(h, "c");
    h.hostEchoes("b");
    expect(texts(h)).toEqual(["c"]);
  });

  test("a key the program left out moves the ones after it back to where they are echoed", () => {
    const h = stalled("xa");
    type(h, "bc");
    h.hostEchoes("ab");
    expect(h.predictor.visible()).toMatchObject([{ row: 0, col: 3, text: "c" }]);
  });

  test("the host going to another row ends the wait: the next key goes to the real cursor", () => {
    const h = stalled("ab");
    h.screen.at = { row: 1, col: 2 };
    h.predictor.wrote();
    expect(type(h, "c")).toMatchObject([{ cell: { row: 1, col: 2 } }]);
  });

  test("a key never echoed is given up once the host has written and the typing paused", () => {
    const h = stalled("x");
    expect(type(h, "a")).toMatchObject([{ cell: { row: 0, col: 2 } }]);
    h.predictor.wrote();
    h.clock.now += EXPIRY - 1;
    expect(type(h, "b")).toMatchObject([{ cell: { row: 0, col: 3 } }]);
    h.predictor.wrote();
    h.clock.now += EXPIRY;
    expect(type(h, "c")).toMatchObject([{ cell: { row: 0, col: 1 } }]);
  });

  test("a pause alone does not end the wait: a host that is silent may still owe the echoes", () => {
    const h = stalled("ab");
    h.clock.now += 5 * EXPIRY;
    expect(type(h, "c")).toMatchObject([{ cell: { row: 0, col: 3 } }]);
  });

  test("a reattach forgets them", () => {
    const h = stalled("ab");
    h.predictor.reset();
    expect(type(h, "c")).toMatchObject([{ cell: { row: 0, col: 1 } }]);
  });
});
