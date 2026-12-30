import { readFileSync } from "node:fs";

type Run = {
  id: number;
  run_attempt: number;
  event: string;
  head_sha: string;
  head_branch: string;
  conclusion: string | null;
};

export function currentFailure(run: Run, latest: Run | undefined, tip: string) {
  return (
    run.event === "push" &&
    run.head_branch === "dev" &&
    run.head_sha === tip &&
    run.conclusion === "failure" &&
    latest?.id === run.id &&
    latest.run_attempt === run.run_attempt &&
    latest.conclusion === "failure"
  );
}

type Commit = {
  sha: string;
  parents: { sha: string }[];
  commit: { message: string; tree: { sha: string } };
};

const HISTORY_LIMIT = 20;
const marker = "<!-- doriterm:dev-ci-incident -->";
const bot = "github-actions[bot]";

function pullNumber(commit: Commit) {
  return commit.parents.length === 2 ? /^Merge pull request #(\d+) from /.exec(commit.commit.message)?.[1] : undefined;
}

type Incident = {
  kind: "multiple" | "already-red" | "direct" | "unknown" | "revert-commit";
  changes: Commit[];
  baseline?: Run;
};

type Decision = Incident | { kind: "revert"; changes: Commit[]; baseline: Run };

/** Changes are newest first and exclude the nearest conclusive first parent. */
export async function assess(
  tip: Commit,
  read: (sha: string) => Promise<Commit>,
  latest: (sha: string) => Promise<Run | undefined>,
): Promise<Decision> {
  const changes = [tip];
  let parent = tip.parents[0]?.sha;
  while (parent && changes.length <= HISTORY_LIMIT) {
    // oxlint-disable-next-line no-await-in-loop -- stop as soon as a parent has a result
    const baseline = await latest(parent);
    if (baseline?.head_sha === parent && (baseline.conclusion === "success" || baseline.conclusion === "failure")) {
      if (baseline.conclusion === "failure") return { kind: "already-red", changes, baseline };
      if (!pullNumber(tip)) return { kind: "direct", changes, baseline };
      // Even a single merge plus a direct push is ambiguous. Only restore the exact green parent.
      if (changes.length !== 1) return { kind: "multiple", changes, baseline };
      if (/\/auto-revert\/|\/revert-\d+|^Revert\b/im.test(tip.commit.message)) {
        return { kind: "revert-commit", changes, baseline };
      }
      return { kind: "revert", changes, baseline };
    }
    if (changes.length === HISTORY_LIMIT) break;
    // oxlint-disable-next-line no-await-in-loop -- only this commit identifies the next first parent
    const commit = await read(parent);
    changes.push(commit);
    parent = commit.parents[0]?.sha;
  }
  return { kind: "unknown", changes };
}

type Request = <T>(path: string, body?: object, method?: string) => Promise<T>;
type Pull = {
  number: number;
  state: string;
  draft: boolean;
  user: { login: string };
  head: { sha: string };
  labels: { name: string }[];
};

type Issue = { number: number; user: { login: string }; body: string | null; pull_request?: unknown };

async function* pages<T>(read: (page: number) => Promise<T[]>) {
  for (let page = 1; ; page++) {
    // oxlint-disable-next-line no-await-in-loop -- a short page ends the listing
    const items = await read(page);
    yield items;
    if (items.length < 100) return;
  }
}

async function incident(api: Request) {
  const list = (page: number) =>
    api<Issue[]>(`issues?state=open&creator=${encodeURIComponent(bot)}&per_page=100&page=${page}`);
  for await (const issues of pages(list)) {
    const found = issues.find(
      (issue) => !issue.pull_request && issue.user.login === bot && issue.body?.startsWith(marker),
    );
    if (found) return found;
  }
  return undefined;
}

function runLink(repo: string, run: Run) {
  return `[CI run ${run.id}](https://github.com/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt})`;
}

async function report(api: Request, repo: string, red: Run, decision: Incident, current: () => Promise<boolean>) {
  const reasons = {
    multiple: "Several changes landed since green CI. No single culprit is known.",
    "already-red": "Dev was already failing before this change.",
    direct: "The tip is a direct push or an unrecognized merge.",
    unknown: `No completed success or failure found within ${HISTORY_LIMIT} first parents.`,
    "revert-commit": "The tip is itself a revert.",
  };
  const failed: string[] = [];
  const list = async (page: number) => {
    const { jobs } = await api<{ jobs: { name: string; conclusion: string }[] }>(
      `actions/runs/${red.id}/attempts/${red.run_attempt}/jobs?per_page=100&page=${page}`,
    );
    return jobs;
  };
  for await (const jobs of pages(list)) {
    for (const job of jobs) {
      if (["failure", "timed_out", "action_required", "startup_failure"].includes(job.conclusion))
        failed.push(job.name);
    }
  }
  const lines = [
    `${runLink(repo, red)} failed at ${red.head_sha}. ${reasons[decision.kind]}`,
    `Failed jobs: ${failed.join(", ") || "none reported"}`,
  ];
  const base = decision.baseline;
  if (base)
    lines.push(
      `${base.conclusion === "success" ? "Last green" : "Previous failure"}: ${base.head_sha} (${runLink(repo, base)})`,
    );
  lines.push("Changes, newest first");
  const changes = await Promise.all(
    decision.changes.map(async (commit) => {
      const number = pullNumber(commit);
      if (!number) return `- ${commit.sha} (direct push or unrecognized merge)`;
      const pr = await api<Pull>(`pulls/${number}`);
      return `- ${commit.sha} #${number} by @${pr.user.login}`;
    }),
  );
  const body = [...lines, changes.join("\n")].join("\n\n");
  const issue = await incident(api);
  if (!(await current())) return;
  if (issue) await api(`issues/${issue.number}/comments`, { body });
  else await api("issues", { title: "Dev CI failed and needs investigation", body: `${marker}\n\n${body}` });
}

export async function reconcile(run: Run, repo: string, api: Request) {
  const latest = async (head: string) =>
    (
      await api<{ workflow_runs: Run[] }>(
        `actions/workflows/ci.yml/runs?event=push&branch=dev&head_sha=${head}&per_page=1`,
      )
    ).workflow_runs[0];
  if (
    run.head_branch === "dev" &&
    run.conclusion === "success" &&
    ["push", "workflow_dispatch", "schedule"].includes(run.event)
  ) {
    const issue = await incident(api);
    if (!issue) return;
    const live = run.event === "push" ? await latest(run.head_sha) : await api<Run>(`actions/runs/${run.id}`);
    if (live?.id !== run.id || live.run_attempt !== run.run_attempt || live.conclusion !== "success") return;
    if ((await api<Commit>("commits/dev")).sha !== run.head_sha) return;
    await api(
      `issues/${issue.number}`,
      {
        state: "closed",
        body: `${issue.body}\n\nResolved by ${runLink(repo, run)} at ${run.head_sha}.`,
      },
      "PATCH",
    );
    return;
  }
  const opening = run.event === "push";
  const match = /^auto-revert\/([a-f0-9]{40})-(\d+)-(\d+)$/.exec(run.head_branch);
  if (!opening && (!match || run.event !== "workflow_dispatch" || run.conclusion !== "success")) return;
  const sha = match?.[1] ?? run.head_sha;
  const red = opening ? run : await api<Run>(`actions/runs/${match?.[2]}`);
  if (match && String(red.run_attempt) !== match[3]) return;
  const current = async () => currentFailure(red, await latest(sha), (await api<Commit>("commits/dev")).sha);
  if (!(await current())) return;

  const merge = await api<Commit>(`commits/${sha}`);
  const decision = await assess(merge, (head) => api<Commit>(`commits/${head}`), latest);
  if (decision.kind !== "revert") {
    if (opening) await report(api, repo, red, decision, current);
    return;
  }
  const parent = decision.baseline.head_sha;
  const tree = (await api<Commit>(`commits/${parent}`)).commit.tree.sha;
  const branch = `auto-revert/${sha}-${red.id}-${red.run_attempt}`;
  const pulls = await api<Pull[]>(`pulls?state=all&base=dev&head=${repo.split("/")[0]}:${branch}`);
  const title = `Revert dev merge ${sha.slice(0, 12)}`;
  const trailer = "Co-authored-by: YeonGyu-Kim <code.yeon.gyu@gmail.com>";
  const dispatch = (ref: string) => api("actions/workflows/ci.yml/dispatches", { ref });
  if (opening) {
    if (pulls.length) return;
    // At the exact merge tip, reverting against parent one restores its tree.
    const commit = await api<{ sha: string }>("git/commits", {
      tree,
      parents: [sha],
      message: `${title}\n\n${trailer}`,
    });
    if (!(await current())) return;
    await api("git/refs", { ref: `refs/heads/${branch}`, sha: commit.sha });
    if (!(await current())) return;
    await api("pulls", {
      base: "dev",
      head: branch,
      title,
      body: `Restore the first parent after [dev CI failed](https://github.com/${repo}/actions/runs/${red.id}).`,
    });
    // Token-created events may not start CI. Explicit dispatch runs the full suite.
    await dispatch(branch);
    return;
  }

  const pull = pulls[0];
  if (
    !pull ||
    pull.state !== "open" ||
    pull.draft ||
    pull.user.login !== bot ||
    pull.head.sha !== run.head_sha ||
    pull.labels.some((label) => label.name === "hold")
  )
    return;
  const candidate = await api<Commit>(`commits/${run.head_sha}`);
  if (candidate.parents.length !== 1 || candidate.parents[0]?.sha !== sha || candidate.commit.tree.sha !== tree) return;
  const live = await api<Run>(`actions/runs/${run.id}`);
  if (live.run_attempt !== run.run_attempt || live.conclusion !== "success" || !(await current())) return;
  const result = await api<{ merged: boolean }>(
    `pulls/${pull.number}/merge`,
    {
      sha: run.head_sha,
      merge_method: "merge",
      commit_message: `${title}\n\n${trailer}`,
    },
    "PUT",
  );
  if (!result.merged) throw new Error("Revert did not merge");
  await dispatch("dev");
}

if (import.meta.main) {
  const repo = process.env["GITHUB_REPOSITORY"];
  const event = process.env["GITHUB_EVENT_PATH"];
  if (!repo || !event) throw new Error("Missing GitHub event");
  const { workflow_run } = JSON.parse(readFileSync(event, "utf8"));
  await reconcile(workflow_run, repo, async (path, body, method) => {
    const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      method: method ?? (body ? "POST" : "GET"),
      headers: { Authorization: `Bearer ${process.env["GITHUB_TOKEN"]}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
    return response.status === 204 ? undefined : response.json();
  });
}
