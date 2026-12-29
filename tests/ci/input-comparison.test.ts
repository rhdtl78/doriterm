import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { INPUT_FILES, inputDiffers, NOT_INPUT } from "../../.github/scripts/deploy-web-gate.ts";
import { ACCEPTED } from "../../apps/web/e2e/input-accepted.ts";

const ROOT = join(import.meta.dir, "..", "..");
type Job = {
  readonly needs?: string | string[];
  readonly if?: string;
  readonly uses?: string;
  readonly secrets?: object;
};
type Workflow = {
  readonly on: { readonly pull_request?: { readonly paths?: readonly string[] } };
  readonly jobs: Record<string, Job & { readonly steps?: readonly { id?: string; env?: Record<string, string> }[] }>;
};
const read = (name: string): Workflow =>
  Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", name), "utf8")) as Workflow;

const isFolder = (path: string): boolean => statSync(join(ROOT, path)).isDirectory();
const paths = [
  ...INPUT_FILES.map((path) => (isFolder(path) ? `${path}/**` : path)),
  ...NOT_INPUT.map((each) => `!${each}`),
];

const repo = mkdtempSync(join(tmpdir(), "input-files-"));
afterAll(() => rmSync(repo, { recursive: true, force: true }));
const git = async (...args: readonly string[]): Promise<string> =>
  (await Bun.$`git -c user.name=t -c user.email=t@t -c commit.gpgsign=false ${args}`.cwd(repo).quiet().text()).trim();

/** Whether a change of this file alone is compared: by the deploy, and by a pull request (the last matching path decides). */
async function compared(path: string): Promise<{ readonly deploy: boolean; readonly pullRequest: boolean }> {
  const from = await git("rev-parse", "HEAD");
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), crypto.randomUUID());
  await git("add", "-A");
  await git("commit", "-qm", "change");
  const last = read("input-comparison.yml").on.pull_request?.paths?.findLast((pattern) =>
    new Bun.Glob(pattern.replace(/^!/, "")).match(path),
  );
  return {
    deploy: await inputDiffers(from, "HEAD", repo),
    pullRequest: last !== undefined && !last.startsWith("!"),
  };
}

test("a pull request and a deploy compare input for the same files", () => {
  expect(read("input-comparison.yml").on.pull_request?.paths).toEqual(paths);
});

test("a change to the line, the session or the terminal's input is compared, and nothing else is", async () => {
  await git("init", "-q");
  await git("commit", "-qm", "first", "--allow-empty");
  const seen: Record<string, unknown> = {};
  const [yes, no] = [
    { deploy: true, pullRequest: true },
    { deploy: false, pullRequest: false },
  ];
  const files = {
    // What #5221 changed.
    "apps/web/src/connection/store.ts": yes,
    "apps/web/src/terminal/use-terminal-input.ts": yes,
    "packages/relay-client/src/dial.ts": yes,
    "packages/protocol/src/input-mark.ts": yes,
    "apps/web/e2e/input-accepted.ts": yes,
    "apps/web/src/connection/store.test.ts": no,
    "packages/protocol/src/git-marks.ts": no,
    "apps/web/src/settings/pair-device.ts": no,
    "apps/host/src/host.ts": no,
    "docs/transport.md": no,
  };
  await Object.keys(files).reduce(async (before, path) => {
    await before;
    seen[path] = await compared(path);
  }, Promise.resolve());
  expect(seen).toEqual(files);
});

test("the deploy compares on its own commit when the gate says so, and the lock's decision reads how that ended", () => {
  const { input, production } = read("deploy-web.yml").jobs;
  expect(input).toMatchObject({
    needs: "gate",
    if: "needs.gate.outputs.input == 'true'",
    uses: "./.github/workflows/input-comparison.yml",
  });
  expect(production?.needs).toContain("input");
  const recheck = production?.steps?.find((step) => step.id === "recheck");
  expect(recheck?.env?.["COMPARED"]).toBe("${{ needs.input.result }}");
});

test("an accepted difference names the release, a row of the comparison and a reason", () => {
  const spec = readFileSync(join(ROOT, "apps/web/e2e/input-comparison.e2e.ts"), "utf8");
  for (const { published, row, reason } of ACCEPTED) {
    expect(published).toMatch(/^v\d+\.\d+\.\d+$/);
    expect(spec).toContain(`"${row}"`);
    expect(reason.trim()).not.toBe("");
  }
});
