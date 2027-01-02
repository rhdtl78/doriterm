import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fitReply, hcCli, STDERR_LIMIT, STDOUT_LIMIT } from "./hc-cli.ts";
import { MAX_MCP_LINE, toolResult } from "./lines.ts";

const fakeHc = (script: string): string => {
  const path = join(mkdtempSync(join(tmpdir(), "dh-hc-cli-")), "hc");
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
};
const lineBytes = (value: unknown): number =>
  Buffer.byteLength(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: toolResult(value, false) })}\n`);

test("any output, escapes and non-ASCII included, is cut to fit one MCP reply line and says so", async () => {
  const run = hcCli({ hc: fakeHc(`awk 'BEGIN { for (i = 0; i < 40000; i++) printf "\\033[31m한글 line %d\\n", i }'`) });
  const result = fitReply(await run(["read", "t1"], { timeoutMs: 30_000, signal: new AbortController().signal }));
  expect(lineBytes(result)).toBeLessThanOrEqual(MAX_MCP_LINE);
  expect(result.truncated).toBe(true);
  expect(result.stdout.length).toBeGreaterThan(1000);
});

test("bounded streaming caps stdout and stderr bytes while draining excess output cleanly", async () => {
  const run = hcCli({
    hc: fakeHc(
      `awk 'BEGIN { for (i = 0; i < 4000; i++) printf "%0100d\\n", i }'\n` +
        `awk 'BEGIN { for (i = 0; i < 600; i++) printf "%0100d\\n", i }' >&2`,
    ),
  });
  const result = await run(["read", "t1"], { timeoutMs: 30_000, signal: new AbortController().signal });
  expect(result.exitCode).toBe(0);
  expect(result.truncated).toBe(true);
  expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(STDOUT_LIMIT);
  expect(Buffer.byteLength(result.stderr)).toBeLessThanOrEqual(STDERR_LIMIT);
});

test("a command that ignores SIGTERM still ends at its deadline", async () => {
  const run = hcCli({ hc: fakeHc(`trap '' TERM; sleep 30`) });
  const started = Date.now();
  const result = await run(["wait", "t1"], { timeoutMs: 300, signal: new AbortController().signal });
  expect(result.timedOut).toBe(true);
  expect(Date.now() - started).toBeLessThan(10_000);
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function waitUntil(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const poll = (): void => {
      if (predicate()) {
        resolve(true);
        return;
      }
      if (Date.now() >= deadline) {
        resolve(false);
        return;
      }
      setTimeout(poll, 10);
    };
    poll();
  });
}

test("cancelling a call still SIGKILLs a grandchild that ignores SIGTERM and holds no stdio pipes open", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dh-hc-cli-stubborn-"));
  const pidFile = join(dir, "grandchild.pid");
  let grandchildPid: number | undefined;
  try {
    const hc = join(dir, "hc");
    writeFileSync(
      hc,
      [
        "#!/bin/sh",
        `sh -c 'trap "" TERM; echo $$ > "$1.tmp"; mv "$1.tmp" "$1"; exec sleep 60' _ ${JSON.stringify(pidFile)} </dev/null >/dev/null 2>&1 &`,
        "exec sleep 60",
        "",
      ].join("\n"),
    );
    chmodSync(hc, 0o755);

    const graceMs = 250;
    const controller = new AbortController();
    const run = hcCli({ hc, killGraceMs: graceMs });
    const pending = run(["wait", "t1"], { timeoutMs: 30_000, signal: controller.signal });

    expect(await waitUntil(() => existsSync(pidFile), 5_000)).toBe(true);
    grandchildPid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);
    expect(Number.isInteger(grandchildPid)).toBe(true);
    expect(alive(grandchildPid)).toBe(true);

    const abortedAt = Date.now();
    controller.abort();
    const result = await pending;
    expect(result.timedOut).toBe(false);

    const pid = grandchildPid;
    expect(await waitUntil(() => !alive(pid), 5_000)).toBe(true);
    expect(Date.now() - abortedAt).toBeGreaterThanOrEqual(150);
  } finally {
    if (grandchildPid !== undefined && alive(grandchildPid)) {
      try {
        process.kill(grandchildPid, "SIGKILL");
      } catch {
        // Already exited.
      }
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
