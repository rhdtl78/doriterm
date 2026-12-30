import { describe, expect, test } from "bun:test";
import { openedByAgent } from "./terminal-opener.ts";

const PARENT = { parent: "t1" };
/** A person's template from an app that gave it the template's name, after its program was lost. */
const LOST = { name: "claude", template: null };

describe("who opened a terminal, by what the core fixes at its start", () => {
  test.each([
    ["the app, for a person", { name: "opened-0a1b2c3d4e5f" }, false],
    ["the app, from a terminal", { name: "opened-0a1b2c3d4e5f", ...PARENT }, false],
    ["one restored for another", { name: "restored-t12", ...PARENT }, false],
    ["one moved for another", { name: "moved-t12", ...PARENT }, false],
    ["one moved for another, in short", { name: "mv-t12", ...PARENT }, false],
    ["a person's shell: hc run typed in it gives a parent and no name", PARENT, false],
    ["the same, from a template", { ...PARENT, template: "claude" }, false],
    ["an agent's terminal, without a name", { parent: "t2" }, false],
    ["our tools for an agent, from the terminal it works in", { name: "spawned-0a1b2c3d4e5f", ...PARENT }, true],
    ["a starter that named it", { name: "review" }, true],
    ["a starter that named it, from a template", { name: "review", template: "claude" }, true],
    ["an older app, from a template: its name is the template's", { name: "claude", template: "claude" }, false],
    ["a template, and nobody says whose", { template: "claude" }, false],
    ["one the core brought back in place: its template is gone", { ...LOST, argv: ["/bin/sh"] }, false],
    ["the same, with the shell's own options", { ...LOST, argv: ["zsh", "-l"] }, false],
    ["the same, a shell set with its own files", { ...LOST, argv: ["bash", "--rcfile", "/x/rc"] }, false],
    ["the same, on Windows", { ...LOST, argv: ["C:\\Windows\\System32\\cmd.exe"] }, false],
    ["the same, started from a terminal", { ...LOST, ...PARENT, argv: ["/bin/sh"] }, false],
    ["one a host started again", { ...LOST, argv: ["/x/doriterm-host", "resume-exec", "/x/launch/1"] }, false],
    [
      "the same, through the person's shell",
      { ...LOST, argv: ["/bin/zsh", "-i", "-c", 'exec "$0" "$@"', "/x/doriterm-host", "resume-exec", "/x/launch/1"] },
      false,
    ],
    ["one that shows no program", { ...LOST, argv: [] }, false],
    ["a starter that named it, by a shell line", { name: "build", argv: ["sh", "-c", "claude"] }, true],
    ["the same, on Windows", { name: "build", argv: ["cmd.exe", "/c", "claude"] }, true],
    ["a shell our own tools named for an agent", { name: "spawned-0a1b2c3d4e5f", argv: ["bash"] }, true],
    ["nobody says", { name: null, parent: null, template: null }, false],
    ["nobody says, with empty words", { name: "", parent: "" }, false],
  ] as const)("%s", (_, facts, expected) => {
    expect(openedByAgent({ argv: ["claude"], ...facts })).toBe(expected);
  });
});
