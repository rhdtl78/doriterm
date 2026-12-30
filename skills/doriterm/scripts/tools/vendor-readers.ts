// `bun tools/vendor-readers.ts` copies the Doriterm app's readers of agents' questions
// and of how one is accepted (packages/protocol/src/approval-accept.ts and every file it imports) to
// src/vendor/person-asked, so this skill judges a screen as the app and its host do without needing either. The copies
// are byte for byte, so the type check of this folder covers them. With --check it writes nothing and fails when the app's files and the copies differ.
import { rm } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { isRaw, parseJson, rawOf, sameJson } from "../src/json.ts";

const SOURCES = join(import.meta.dir, "..", "..", "..", "..", "packages", "protocol", "src");
const OUTPUT = join(import.meta.dir, "..", "src", "vendor", "person-asked");
const ENTRY = "approval-accept.ts";
const INDEX = `// Written by tools/vendor-readers.ts. Do not edit.
export {
  acceptMarkOf,
  acceptPrompt,
  AcceptRefused,
  checkAccept,
  type AcceptCore,
  type AcceptMark,
  type Acceptance,
} from "./${ENTRY}";
export { approvalClock } from "./approval-answer.ts";
export { parseJson } from "./json.ts";
export { isConflict, HcRpcError } from "./jsonrpc.ts";
export { personAsked, terminalAsksPerson } from "./person-asked.ts";
export { openedByAgent, type StartFacts } from "./terminal-opener.ts";
export type { Terminal } from "./__generated__/hc-api.ts";
`;
const IMPORTED = /^(?:import|export)\b[^;]*?\bfrom "([^"]+)"/gm;
const sha = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");

/** The entry and every file it imports, types included, each by its path below the app's sources. */
const collect = async (file: string, seen: Map<string, string>): Promise<void> => {
  const name = relative(SOURCES, file).split("\\").join("/");
  if (seen.has(name)) return;
  const text = await Bun.file(file).text();
  seen.set(name, text);
  const paths = [...text.matchAll(IMPORTED)].map(([, path = ""]) => path);
  const outside = paths.filter((path) => !path.startsWith("."));
  if (outside.length > 0) throw new Error(`${name} imports ${outside.join(", ")}: not copied`);
  await Promise.all(paths.map((path) => collect(join(dirname(file), path), seen)));
};

const found = new Map<string, string>();
await collect(join(SOURCES, ENTRY), found);
const texts = [...found, ["index.ts", INDEX] as const].toSorted(([a], [b]) => a.localeCompare(b));
const files = Object.fromEntries(texts.map(([name, text]) => [name, sha(text)]));

if (process.argv.includes("--check")) {
  // check-vendor.ts holds the copies to these sums.
  const recorded = parseJson(await Bun.file(join(OUTPUT, "SOURCE.json")).text());
  if (!isRaw(recorded) || !sameJson(rawOf(recorded["files"]), files)) {
    console.error(
      "the app's readers changed: run `bun tools/vendor-readers.ts` and commit src/vendor/person-asked",
    );
    process.exit(1);
  }
  console.log("src/vendor/person-asked holds the app's readers as they are");
} else {
  await rm(OUTPUT, { recursive: true, force: true });
  await Promise.all(texts.map(([name, text]) => Bun.write(join(OUTPUT, name), text)));
  const source = { from: `packages/protocol/src/${ENTRY}`, files };
  await Bun.write(join(OUTPUT, "SOURCE.json"), `${JSON.stringify(source, null, 2)}\n`);
  console.log(`src/vendor/person-asked holds ${found.size} files of the app`);
}
