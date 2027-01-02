import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { AcceptRefused, checkAccept, markAccept } from "./approval-accept.ts";
import { readApproval } from "./approval-live.ts";
import { markApproval } from "./approval-prompt.ts";
import { notDrawnYet, readScreenPrompt } from "./approval-screen.ts";
import { personAsked } from "./person-asked.ts";
import { agents, codeOf, machineOver, recorded } from "./testing/accepting.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";

const screen = (name: string) =>
  readFileSync(`${import.meta.dir}/testing/claude-screens/2.1.358-200x120-${name}.txt`, "utf8");
const UNDRAWN = screen("edit-undrawn");
const DRAWN = screen("edit-drawn");
const NEW_FILE = recorded("write-3-line-file-no-phone-yet");
const read = (text: string) => readScreenPrompt("claude-code", text);

describe('an edit window whose change is still "…"', () => {
  test("is no question yet; with its change it is one", () => {
    expect([read(UNDRAWN), notDrawnYet(UNDRAWN)]).toEqual([undefined, true]);
    expect(read(DRAWN)).toMatchObject({
      asks: "wants to edit",
      command: "README.md",
      body: "1 -# trial\n1 +# trial two",
    });
    expect(notDrawnYet(DRAWN)).toBe(false);
  });

  test("a new file's window is read by the same rule", () => {
    const undrawn = NEW_FILE.replace(/( +\d short line \d\n)+/, "…\n");
    expect([read(undrawn), notDrawnYet(undrawn)]).toEqual([undefined, true]);
    expect(read(NEW_FILE)).toMatchObject({ asks: "wants to create" });
  });

  test.each([
    ["a line of the change is …", DRAWN.replace("+# trial two", "+…")],
    ["… stands beside the change", DRAWN.replace(" 1 -# trial\n", "…\n 1 -# trial\n")],
    ["a command is …", recorded("bash-1lines-no-phone-yet").replace(/^ *touch .*$/m, " …")],
  ])("%s: read as before", (_, text) => {
    expect(read(text)).toBeDefined();
    expect(notDrawnYet(text)).toBe(false);
  });

  test("takes no plain keys either", () => {
    expect(personAsked(agents(), UNDRAWN)).toBe(true);
    expect(personAsked(agents({ app: "claude-code", state: "idle" }), UNDRAWN)).toBe(true);
  });
});

/** A core on which the change stands after so many pauses. */
const drawing = (after: number) => {
  const core = new MemoryApprovalCore(agents(), UNDRAWN);
  let paused = 0;
  core.showAfterKeys("$ ");
  return {
    core,
    pause: async () => {
      paused += 1;
      if (paused === after) core.show(agents(), DRAWN);
    },
  };
};

describe("an answer waits for the change", () => {
  test.each([1, 3])("which stands after %d looks: accepted, with one key", async (after) => {
    const { core, pause } = drawing(after);
    expect(await codeOf(machineOver(core, pause).accept(["Yes"]))).toBe("accepted");
    expect(core.pressed.map(({ keys }) => keys)).toEqual([["1"]]);
  });

  test("which never comes: refused in the end, nothing typed, and it may be called again", async () => {
    const { core, pause } = drawing(Number.POSITIVE_INFINITY);
    const refused = machineOver(core, pause).accept(["Yes"]);
    await expect(refused).rejects.toMatchObject({ code: "unread" });
    await expect(refused).rejects.toThrow("the change it asks about is not drawn yet; nothing was typed");
    expect([core.pressed, core.docNames()]).toEqual([[], []]);
    core.show(agents(), DRAWN);
    expect(await codeOf(machineOver(core, pause).accept(["Yes"]))).toBe("accepted");
  });

  test("the machine that holds the terminal lets no key in before it stands there", async () => {
    const mark = markApproval(agents(), DRAWN);
    if (mark === undefined) throw new Error("not read");
    const judged = (text: string) =>
      checkAccept(new MemoryApprovalCore(agents(), text), "t3", markAccept(mark, ["Yes"]), { keys: ["1"] });
    await expect(judged(UNDRAWN)).rejects.toBeInstanceOf(AcceptRefused);
    await expect(judged(UNDRAWN)).rejects.toMatchObject({ code: "unread" });
    expect(await judged(DRAWN)).toBeUndefined();
  });

  test("one read for a card comes back with the change", async () => {
    const { core, pause } = drawing(2);
    expect((await readApproval(core, "t3", pause))?.prompt.body).toContain("+# trial two");
    expect(await readApproval(drawing(Number.POSITIVE_INFINITY).core, "t3", pause)).toBeUndefined();
  });
});
