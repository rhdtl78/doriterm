import { describe, expect, test } from "bun:test";
import { questionKey } from "./question-key.ts";

describe("questionKey", () => {
  const keys: ReadonlyArray<[string, string | undefined]> = [
    ["\r", "enter"],
    ["\u001b[13u", "enter"],
    ["\u001b[13;5u", "enter"],
    ["\u001b[13;1:3u", undefined],
    ["\u001b[57414u", "enter"],
    ["\u001b[27;5;13~", "enter"],
    ["\u001b[A", "up"],
    ["\u001bOB", "down"],
    ["\u001b[1;1:3B", undefined],
    ["\u001b[50u", "2"],
    ["\u001b[99;5u", undefined],
    ["\u001b", "escape"],
    ["\u007f", "backspace"],
    ["2", "2"],
    ["안", "안"],
    ["\u0003", undefined],
    ["\u001b[200~text\u001b[201~", undefined],
    ["\u001b[<0;10;10M", undefined],
  ];
  for (const [data, name] of keys) {
    test(`${JSON.stringify(data)} is ${String(name)}`, () => {
      expect(questionKey(data)).toBe(name);
    });
  }
});
