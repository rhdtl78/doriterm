import { expect, test } from "bun:test";
import { assess, currentFailure, reconcile } from "./auto-revert.ts";

// First-parent chain of the failed push, newest first. Only the CI results vary across cases.
const history = [
  ["9a3286749df435e340794737cf6920bb43526278", 5648, 52506680495],
  ["1f991c9c76cb0821774530c3b0423f92341910bd", 4722, 52506662782],
  ["96318acb4192996ae79e848a175a47c0a778e91b", 5644, 52505927486],
  ["83393b5e13be7ac012a43eaac1739ed70769666f", 4674, 52505798876],
  ["f0fb5a97d3bf5bb24bb5e6dda9f08e13b007a105", 5641, 52505781940],
  ["63c73ff3b9a1f37fc2c25c4ba65eb611f234f4c5", 5643, 52505761351],
  ["4c29e47298d69e22afcd5b67f0b9c82eedb0ec8d", 5640, 52505744245],
] as const;
const sha: string = history[0][0];
const red = { id: 1, run_attempt: 1, event: "push", head_sha: sha, head_branch: "dev", conclusion: "failure" };
const green = {
  ...red,
  id: 2,
  event: "workflow_dispatch",
  head_sha: "revert",
  head_branch: `auto-revert/${sha}-1-1`,
  conclusion: "success",
};

test("only the latest failed dev push at the tip qualifies", () => {
  expect(currentFailure(red, red, sha)).toBe(true);
  for (const conclusion of ["success", "cancelled", null]) {
    const run = { ...red, conclusion };
    expect(currentFailure(run, run, sha)).toBe(false);
  }
  expect(currentFailure(red, red, "newer")).toBe(false);
  expect(currentFailure(red, { ...red, run_attempt: 2 }, sha)).toBe(false);
  expect(currentFailure(red, { ...red, id: 3 }, sha)).toBe(false);
});

async function simulate(run: typeof red, tree = "original", tip: string = sha, labels: { name: string }[] = []) {
  const writes: string[] = [];
  await reconcile(run, "owner/repo", async <T>(path: string, body?: object) => {
    if (body) {
      writes.push(path);
      return { merged: true, sha: "revert" } as T;
    }
    if (path.startsWith("actions/workflows/"))
      return {
        workflow_runs: [path.includes("head_sha=parent") ? { ...red, head_sha: "parent", conclusion: "success" } : red],
      } as T;
    if (path.startsWith("pulls?"))
      return (
        run === red
          ? []
          : [{ number: 3, state: "open", labels, head: { sha: "revert" }, user: { login: "github-actions[bot]" } }]
      ) as T;
    const reads: Record<string, unknown> = {
      "actions/runs/1": red,
      "actions/runs/2": green,
      "commits/dev": { sha: tip },
      [`commits/${sha}`]: {
        parents: [{ sha: "parent" }, { sha: "topic" }],
        commit: { message: "Merge pull request #1 from owner/topic" },
      },
      "commits/parent": { commit: { tree: { sha: "original" } } },
      "commits/revert": { parents: [{ sha }], commit: { tree: { sha: tree } } },
    };
    if (!(path in reads)) throw Error(path);
    return reads[path] as T;
  });
  return writes;
}

test("a new failure opens a revert and starts full CI", async () => {
  expect(await simulate(red)).toEqual(["git/commits", "git/refs", "pulls", "actions/workflows/ci.yml/dispatches"]);
});
test("only green CI on the exact restore can land", async () => {
  expect(await simulate(green)).toEqual(["pulls/3/merge", "actions/workflows/ci.yml/dispatches"]);
  expect(await simulate(green, "modified")).toEqual([]);
  expect(await simulate(green, "original", "newer")).toEqual([]);
  expect(await simulate(green, "original", sha, [{ name: "hold" }])).toEqual([]);
  expect(await simulate({ ...green, conclusion: "cancelled" })).toEqual([]);
});

type Push = typeof red;
type Write = { path: string; body: { body?: string; state?: string }; method?: string };
const runner = { login: "github-actions[bot]" };
const marker = "<!-- doriterm:dev-ci-incident -->";

function fixture() {
  const runs = new Map<string, Push>();
  const commits = new Map<
    string,
    { sha: string; parents: { sha: string }[]; commit: { message: string; tree: { sha: string } } }
  >();
  for (const [index, [head, number, id]] of history.entries()) {
    const conclusion = index === 0 ? "failure" : index === history.length - 1 ? "success" : "cancelled";
    runs.set(head, { ...red, id, head_sha: head, conclusion });
    const parent = history[index + 1]?.[0];
    commits.set(head, {
      sha: head,
      parents: parent ? [{ sha: parent }, { sha: "topic" }] : [],
      commit: { message: `Merge pull request #${number} from owner/topic`, tree: { sha: "original" } },
    });
  }

  const writes: Write[] = [];
  const issues = [
    { number: 1, body: marker, user: { login: "other" } },
    { number: 2, body: "unrelated", user: runner },
    { number: 3, body: marker, user: runner, pull_request: {} },
  ];
  const state = { tip: String(sha), fail: "", moveOnReport: false };
  const api = async <T>(path: string, body?: Write["body"], method = "POST") => {
    if (path === state.fail) throw new Error("API unavailable");
    if (body) {
      writes.push({ path, body, method });
      if (path === "issues") issues.push({ number: 4, body: body.body ?? "", user: runner });
      return { sha: "restore" } as T;
    }
    if (path === "commits/dev") return { sha: state.tip } as T;
    if (path.startsWith("commits/")) return commits.get(path.slice(8)) as T;
    if (path.startsWith("actions/workflows/")) {
      const head = new URLSearchParams(path.split("?")[1]).get("head_sha") ?? "";
      const result = runs.get(head);
      return { workflow_runs: result ? [result] : [] } as T;
    }
    if (path.includes("/jobs?"))
      return {
        jobs: [
          { name: "Check", conclusion: "failure" },
          { name: "Passing job", conclusion: "success" },
        ],
      } as T;
    if (path.startsWith("issues?")) {
      if (state.moveOnReport) state.tip = "newer";
      return issues as T;
    }
    if (path.startsWith("pulls/")) return { user: { login: "author-" + path.slice(6) } } as T;
    if (path.startsWith("pulls?")) return [] as T;
    throw new Error(path);
  };
  const run = async () => {
    const push = runs.get(state.tip);
    if (!push) throw new Error("Missing fixture push");
    await reconcile(push, "owner/repo", api);
  };
  return { state, commits, runs, run, writes, api };
}

test("the five cancelled parents of 9a328674 identify a six-merge range, not one culprit", async () => {
  const f = fixture();
  await f.run();
  expect(f.writes.map((w) => w.path)).toEqual(["issues"]);
  const report = f.writes[0]?.body.body;
  expect(report).toStartWith(marker);
  expect(report).toContain("/actions/runs/52506680495/attempts/1");
  expect(report).toContain("Check");
  expect(report).not.toContain("Passing job");
  expect(report).toContain("Last green: " + history[6][0]);
  for (const [head, number] of history.slice(0, 6)) expect(report).toContain(`${head} #${number} by @author-${number}`);
  expect(report).not.toContain("#5640");
});

test("missing and skipped results are transparent to the first-parent walk", async () => {
  const f = fixture();
  f.runs.delete(history[1][0]);
  f.runs.set(history[2][0], { ...red, head_sha: history[2][0], conclusion: "skipped" });
  await f.run();
  expect(f.writes[0]?.body.body).toContain(history[6][0]);
});

test("only one change after a green first parent starts the restore", async () => {
  const f = fixture();
  f.runs.set(history[1][0], { ...red, id: 99, head_sha: history[1][0], conclusion: "success" });
  await f.run();
  expect(f.writes.map((w) => w.path)).toEqual([
    "git/commits",
    "git/refs",
    "pulls",
    "actions/workflows/ci.yml/dispatches",
  ]);
});

test("the nearest red parent stops the walk before a more distant green", async () => {
  const f = fixture();
  f.runs.set(history[3][0], { ...red, head_sha: history[3][0] });
  await f.run();
  expect(f.writes.map((w) => w.path)).toEqual(["issues"]);
  expect(f.writes[0]?.body.body).toContain("Previous failure: " + history[3][0]);
  expect(f.writes[0]?.body.body).not.toContain(history[6][0]);
});

test("unknown history reports an incident and the walk is bounded even without any CI", async () => {
  const f = fixture();
  f.runs.delete(history[6][0]);
  await f.run();
  expect(f.writes[0]?.body.body).toContain("No completed success or failure");
  const tip = f.commits.get(sha);
  if (!tip) throw new Error("missing tip");
  let reads = 0;
  const decision = await assess(
    tip,
    async () => tip,
    async () => {
      if (++reads > 20) throw new Error("past the bound");
      return undefined;
    },
  );
  expect(decision.kind).toBe("unknown");
  expect(reads).toBe(20);
});

test("a direct push explains why it cannot be reverted", async () => {
  const f = fixture();
  f.commits.get(sha)?.parents.pop();
  await f.run();
  expect(f.writes.map((w) => w.path)).toEqual(["issues"]);
  expect(f.writes[0]?.body.body).toContain("direct push");
});

test("a revert after green never triggers a revert of the revert", async () => {
  const f = fixture();
  const tip = f.commits.get(sha);
  if (!tip) throw new Error("missing tip");
  tip.commit.message = "Merge pull request #5648 from owner/auto-revert/restore";
  f.runs.set(history[1][0], { ...red, head_sha: history[1][0], conclusion: "success" });
  await f.run();
  expect(f.writes.map((w) => w.path)).toEqual(["issues"]);
  expect(f.writes[0]?.body.body).toContain("itself a revert");
});

test("two failures update one marked issue and the next full green run closes it with a link", async () => {
  const f = fixture();
  await f.run();
  f.state.tip = "next";
  f.runs.set("next", { ...red, id: 101, head_sha: "next" });
  f.commits.set("next", {
    sha: "next",
    parents: [{ sha }, { sha: "topic" }],
    commit: { message: "Merge pull request #5649 from owner/topic", tree: { sha: "changed" } },
  });
  await f.run();
  expect(f.writes[1]?.body.body).toContain("already failing");
  expect(f.writes[1]?.body.body).toContain("/actions/runs/101/");
  f.state.tip = "fixed";
  f.runs.set("fixed", { ...red, id: 102, head_sha: "fixed", conclusion: "success" });
  await f.run();
  expect(f.writes.map((w) => w.path)).toEqual(["issues", "issues/4/comments", "issues/4"]);
  expect(f.writes[2]).toMatchObject({ method: "PATCH", body: { state: "closed" } });
  expect(f.writes[2]?.body.body).toContain("/actions/runs/102/");
  expect(f.writes[2]?.body.body).toStartWith(marker);
});

test("green ignores an unrelated bot issue, a marked PR and a copied marker", async () => {
  const f = fixture();
  f.state.tip = history[6][0];
  await f.run();
  expect(f.writes).toEqual([]);
});

test("a change of tip during reporting suppresses the write", async () => {
  const f = fixture();
  f.state.moveOnReport = true;
  await f.run();
  expect(f.writes).toEqual([]);
});

test("controller API failures propagate", async () => {
  const f = fixture();
  f.state.fail = "pulls/4722";
  await expect(f.run()).rejects.toThrow("API unavailable");
  expect(f.writes).toEqual([]);
});

test("the successful second attempt on 9a328674 closes the incident, a stale completion cannot", async () => {
  const f = fixture();
  await f.run();
  const success = { ...red, id: history[0][2], conclusion: "success" };
  f.runs.set(sha, { ...success, run_attempt: 2 });
  await reconcile(success, "owner/repo", f.api);
  expect(f.writes).toHaveLength(1);
  await f.run();
  expect(f.writes[1]?.body.body).toContain("/actions/runs/52506680495/attempts/2");
  expect(f.writes[1]?.body.state).toBe("closed");
});

test("failure to create an incident fails the controller", async () => {
  const f = fixture();
  f.state.fail = "issues";
  await expect(f.run()).rejects.toThrow("API unavailable");
});

for (const event of ["workflow_dispatch", "schedule"]) {
  test(`a full green dev ${event} closes only at the current tip`, async () => {
    const f = fixture();
    await f.run();
    const recovery = { ...red, event, head_sha: "fixed", id: 103, conclusion: "success" };
    const api = async <T>(path: string, body?: object, method?: string) =>
      path === "actions/runs/103" ? (recovery as T) : f.api<T>(path, body, method);
    await reconcile(recovery, "owner/repo", api);
    expect(f.writes).toHaveLength(1);
    f.state.tip = recovery.head_sha;
    await reconcile(recovery, "owner/repo", api);
    expect(f.writes[1]?.body.state).toBe("closed");
    expect(f.writes[1]?.body.body).toContain("/actions/runs/103/");
  });
}
