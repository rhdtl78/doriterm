// `bun trust-agent.ts`: asks whether to trust a folder as Claude Code does, from its recorded screen: ↓ and ↑ move the
// cursor over its two rows, Enter chooses the one it stands on, and any other key is written under the question.
import { readFileSync } from "node:fs";

const RECORDED = `${import.meta.dir}/../../../../packages/protocol/src/testing/claude-screens`;
const [onNo = "", onYes = ""] = ["trust-folder", "trust-folder-on-yes"].map((name) =>
  readFileSync(`${RECORDED}/2.1.356-200x120-${name}.txt`, "utf8").trimEnd().replaceAll("\n", "\r\n"),
);
const report = (fields: string) => process.stdout.write(`\u001B]7501;${fields}\u001B\\`);
let isOnYes = false;
const draw = () => process.stdout.write(`\u001B[2J\u001B[H${isOnYes ? onYes : onNo}`);

process.stdin.setRawMode(true);
process.stdin.on("data", (chunk) => {
  for (const key of chunk.toString("utf8").replaceAll("\u001B[B", "↓").replaceAll("\u001B[A", "↑")) {
    if (key === "↓" || key === "↑") {
      isOnYes = key === "↓";
      draw();
    } else if (key === "\r") {
      process.stdout.write(`\u001B[2J\u001B[H● ${isOnYes ? "Trusted" : "Declined"}\r\n`);
      report("state=idle:app=claude-code");
    } else process.stdout.write(`\r\nstray key ${JSON.stringify(key)}`);
  }
});
draw();
report("state=blocked:kind=permission:app=claude-code:msg=trust this folder");
