import { AGENT, ASKED, CANCEL, cursorOf, isNo, option } from "./approval-claude-rows.ts";
import { contextAbove, type Found, lastIndex, type OptionRow, ruleAt } from "./approval-rows.ts";

const QUESTION = /^ Trust this (folder|repository)\?$/;
const ROW = /^ ([❯ ]) (\S.*)$/;
const FOOTER = " enter to confirm · esc to cancel";
const ENDS = "Claude Code didn't start because this folder isn't trusted.";
/** What stands before each line of a path the screen is too narrow for. */
const WRAPPED = /^ │ /;

/**
 * Claude Code's question before it works in a folder for the first time, as 2.1.356 draws it:
 *
 *     ──────────────
 *      Trust this folder?                    (`Trust this repository?` below the top of one)
 *
 *      /work/project                         (` │ /work` over ` │ /project` where it does not fit)
 *
 *      Files here can run code without asking. Learn more
 *
 *      ❯ No, exit
 *        Yes, I trust this folder
 *
 *      enter to confirm · esc to cancel
 *
 * Its two rows have no number. The cursor is moved to Yes and Enter pressed; No is chosen with the dialog's own cancel key,
 * wherever the cursor stands. Only this drawing is read, with these two rows: with any other, how far the cursor has to go
 * would be a guess.
 */
export function readTrust(lines: readonly string[]): Found | undefined {
  const end = lastIndex(lines, (line) => line.trim() !== "");
  const top = lastIndex(lines, (line, at) => ruleAt(line, 0, "─") && QUESTION.test(lines[at + 1] ?? ""), end);
  const what = QUESTION.exec(lines[top + 1] ?? "")?.[1];
  if (top === -1 || what === undefined || lines[end] !== FOOTER) return undefined;
  const between = lines.slice(top + 2, end);
  const [first = "", no = "", yes = "", last = ""] = between.slice(-4);
  const rows = [no, yes].map((line, at): OptionRow => {
    const [, cursor, label = ""] = ROW.exec(line) ?? [];
    return { number: String(at + 1), label, cursor: cursor === "❯" };
  });
  const labels = rows.map((row) => row.label).join("\n");
  if (first !== "" || last !== "" || labels !== `No, exit\nYes, I trust this ${what}`) return undefined;
  if (rows.filter((row) => row.cursor).length !== 1) return undefined;
  const [place = "", ...words] = between
    .slice(0, -4)
    .join("\n")
    .split("\n\n")
    .map((part) => part.replace(/^\n+/, ""))
    .filter((part) => part !== "");
  const folder = place.split("\n").map((line) => line.replace(WRAPPED, "").trim());
  const command = folder.join(WRAPPED.test(place) ? "" : "\n");
  const body = words.map((part) => part.replaceAll(/\s+/g, " ").trim()).join("\n");
  const question = `Trust this ${what}?`;
  const options = rows.map((row) =>
    isNo(row.label)
      ? option(row, { keys: [CANCEL.key], declines: true, ends: ENDS })
      : option(row, { keys: [], open: ["enter"] }),
  );
  const cursor = cursorOf(rows);
  return {
    prompt: {
      agent: AGENT,
      kind: "permission",
      asks: `asks to trust a ${what}`,
      question,
      command,
      body,
      context: contextAbove(lines, top, ASKED),
      files: [],
      multi: false,
      options,
      cancel: CANCEL,
      ...(cursor === undefined ? {} : { cursor }),
      block: [question, command, body, ...options.map((row) => row.label)].join("\n"),
    },
    end,
  };
}
