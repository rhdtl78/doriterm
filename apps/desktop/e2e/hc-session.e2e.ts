import { expect, test } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";

test("dispose keeps scratch state until the core, not just its control client, exits", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dd-stop-test-"));
  const client = join(dir, "control");
  writeFileSync(client, "", { mode: 0o755 });
  const session = scratchHcSession(client);
  // A separate process owns the state. It flushes one last file after its client has answered stop and exited.
  const core = spawn(process.execPath, [
    "-e",
    `process.stdin.resume(); process.once("SIGUSR2", () => setTimeout(() => {
      require("node:fs").writeFileSync(process.argv[1], "flushed");
      process.exit(0);
    }, 200)); process.stdout.write("ready");`,
    join(session.env["XDG_STATE_HOME"] ?? "", "last-write"),
  ]);
  const exited = once(core, "exit");
  try {
    await once(core.stdout, "data");
    writeFileSync(
      client,
      `#!/bin/sh\nread -r request\nkill -USR2 ${core.pid}\nprintf '%s\\n' '{"jsonrpc":"2.0","id":1,"result":{"pid":${core.pid}}}' '{"jsonrpc":"2.0","id":2,"result":{}}'\n`,
      {
        mode: 0o755,
      },
    );
    await session.dispose();
    expect((await exited)[0]).toBe(0);
    expect(existsSync(session.env["XDG_STATE_HOME"] ?? "")).toBe(false);
  } finally {
    if (core.exitCode === null && core.signalCode === null) core.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a connect that a closing host had on its way does not bring the core back once it is stopped (#5702)", async () => {
  const session = scratchHcSession();
  const env = { ...process.env, ...session.env };
  const connect = (): ReturnType<typeof spawnSync> =>
    spawnSync(session.env["HC_BIN"] ?? "", ["connect"], {
      env,
      input: '{"jsonrpc":"2.0","id":1,"method":"server.status"}\n',
      encoding: "utf8",
      timeout: 20_000,
    });
  expect(connect().stdout).toContain('"pid"');
  await session.dispose();
  expect(connect().stdout ?? "").not.toContain('"pid"');
  expect(existsSync(session.env["XDG_STATE_HOME"] ?? "")).toBe(false);
});
