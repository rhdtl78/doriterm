// `bun trust-agent.ts`: asks whether to trust a folder as Claude Code does, from its recorded screen: ↓ and ↑ move the
// cursor over its two rows, Enter chooses the one it stands on, Esc chooses No, and any other key is written under the question. It
// ends on No.
import { readFileSync } from "node:fs";

const RECORDED = `${import.meta.dir}/../../../../packages/protocol/src/testing/claude-screens`;
const [onNo = "", onYes = ""] = ["trust-folder", "trust-folder-on-yes"].map((name) =>
  readFileSync(`${RECORDED}/2.1.356-200x120-${name}.txt`, "utf8").trimEnd().replaceAll("\n", "\r\n"),
);
const report = (fields: string) => process.stdout.write(`\u001B]7501;${fields}\u001B\\`);
/**
 * With `settles` it takes no keys right after it has drawn; with `redraws` it draws its window again a little after
 * the first arrow it took, with the cursor where it began.
 */
const takesFrom = process.argv.includes("settles") ? performance.now() + 2000 : 0;
let redraws = process.argv.includes("redraws");
let isOnYes = false;
const draw = () => process.stdout.write(`\u001B[2J\u001B[H${isOnYes ? onYes : onNo}`);

process.stdin.setRawMode(true);
process.stdin.on("data", (chunk) => {
  if (performance.now() < takesFrom) return;
  for (const key of chunk.toString("utf8").replaceAll("\u001B[B", "↓").replaceAll("\u001B[A", "↑")) {
    if (key === "↓" || key === "↑") {
      isOnYes = key === "↓";
      draw();
      if (redraws)
        setTimeout(() => {
          isOnYes = false;
          draw();
        }, 150);
      redraws = false;
    } else if (key === "\r" || key === "\u001B") {
      if (!isOnYes || key === "\u001B") {
        process.stdout.write("\r\nClaude Code didn't start because this folder isn't trusted.\r\n");
        process.exit(1);
      }
      process.stdout.write("\u001B[2J\u001B[H● Trusted\r\n");
      report("state=idle:app=claude-code");
    } else process.stdout.write(`\r\nstray key ${JSON.stringify(key)}`);
  }
});
draw();
report("state=blocked:kind=permission:app=claude-code:msg=trust this folder");
