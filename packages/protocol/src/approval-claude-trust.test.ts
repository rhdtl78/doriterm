import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { replyKeys } from "./approval-reply.ts";
import { readScreenPrompt } from "./approval-screen.ts";

const recorded = (name: string) =>
  readFileSync(`${import.meta.dir}/testing/claude-screens/2.1.356-${name}.txt`, "utf8");
const read = (screen: string) => readScreenPrompt("claude-code", screen);
const FOLDER = recorded("200x120-trust-folder");

const keysOf = (screen: string) => {
  const prompt = read(screen);
  return ["1", "2"].map((option) => prompt && replyKeys(prompt, { kind: "option", option }));
};

describe("Claude Code's question before it works in a new folder", () => {
  test.each([
    ["200x120-trust-folder", "folder", "/tmp/work/project"],
    ["36x23-trust-folder", "folder", "/tmp/work/project"],
    ["200x120-trust-repository", "repository", "/tmp/work/repo"],
    ["36x23-trust-repository", "repository", "/tmp/work/repo"],
  ])("%s is read whole", (name, what, place) => {
    const prompt = read(recorded(name));
    expect(prompt).toMatchObject({
      kind: "permission",
      asks: `asks to trust a ${what}`,
      question: `Trust this ${what}?`,
      command: place,
      body: "Files here can run code without asking. Learn more",
      cursor: "1",
    });
    expect(prompt?.options.map(({ label, declines }) => [label, declines])).toEqual([
      ["No, exit", true],
      [`Yes, I trust this ${what}`, false],
    ]);
  });

  test("No has the cancel key wherever the cursor stands; Yes is reached from there, then Enter", () => {
    expect(keysOf(FOLDER)).toEqual([["esc"], ["down", "enter"]]);
    expect(keysOf(recorded("200x120-trust-folder-on-yes"))).toEqual([["esc"], ["enter"]]);
  });

  test("a path the screen is too narrow for is one path again", () => {
    const narrow = recorded("36x23-trust-folder").replace(
      " /tmp/work/project",
      " │ /home/someone/projects/a-long-one\n │ /project",
    );
    expect(read(narrow)?.command).toBe("/home/someone/projects/a-long-one/project");
  });

  test.each([
    ["a third row", (text: string) => text.replace(" ❯ No, exit", " ❯ No, exit\n   Yes, once")],
    ["another second row", (text: string) => text.replace("Yes, I trust this folder", "Yes, and my home folder")],
    ["no cursor", (text: string) => text.replace(" ❯ No, exit", "   No, exit")],
    ["other keys at its foot", (text: string) => text.replace("enter to confirm", "y to confirm")],
    ["more text under it", (text: string) => `${text}\n❯ `],
  ])("one with %s is not read", (_, change) => {
    expect(change(FOLDER)).not.toBe(FOLDER);
    expect(read(change(FOLDER))).toBeUndefined();
  });
});
