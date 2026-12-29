// The look stands behind each way this skill connects to a core: the SDK and the Bunshin client.
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { connect as connectBunshin } from "../herdr-bunshin.ts";
import { connect } from "../sdk.ts";
import type { Raw } from "../src/json.ts";
import { statusReply } from "./support/hc-shapes.ts";
import { codeOf } from "./support/waiting-machine.ts";
import { scratchDir } from "./support/scratch.ts";

const ASKS = { app: "claude-code", state: "blocked", kind: "permission", msg: "Continue?" };
const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

/** A core's socket that shows one terminal asking for a permission, and keeps the calls it got. */
const askingCore = (status: Raw = ASKS) => {
  const socket = `${scratchDir()}/c.sock`;
  const calls: string[] = [];
  const listener = Bun.listen({
    unix: socket,
    socket: {
      data(peer, bytes) {
        for (const line of bytes.toString().split("\n").filter(Boolean)) {
          const { id, method }: { id: number; method: string } = JSON.parse(line);
          calls.push(method);
          const terminal = {
            address: "t3",
            name: "lane",
            state: "live",
            status,
            labels: {},
            argv: ["claude"],
            cwd: "/w",
          };
          const results: Readonly<Record<string, unknown>> = {
            "terminal.read": { text: "Continue?" },
            "terminal.get": terminal,
            "terminal.list": { terminals: [terminal], machines: [] },
            "server.status": statusReply("self", "core-self"),
            "machine.list": { machines: [] },
          };
          const result = results[method] ?? {};
          peer.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
        }
      },
    },
  });
  stops.push(() => {
    listener.stop(true);
    rmSync(dirname(socket), { recursive: true, force: true });
  });
  return { socket, calls };
};

test("a terminal handle, the raw client and the Bunshin client all look first", async () => {
  const { socket, calls } = askingCore();
  const dt = connect({ hc: { socket } });
  const term = dt.terminal("t3");
  expect(await codeOf(term.send("yes", { force: true }))).toBe("person_only");
  expect(await codeOf(term.keys("enter"))).toBe("person_only");
  expect(await codeOf(dt.hc.terminal.keys({ terminal: "t3", keys: ["enter"] }))).toBe(
    "person_only",
  );
  const [machine] = await connectBunshin({ hc: { socket }, executor: "off" }).machines.list();
  if (machine === undefined) throw new Error("the core's own machine is not listed");
  calls.length = 0;
  const typed = machine.write_stdin({ handle_id: "t3", data: "yes\n" });
  await expect(typed).rejects.toThrow("waits for a person");
  expect(calls).toContain("terminal.read");
  expect(calls).not.toContain("terminal.send");
  expect(calls).not.toContain("terminal.keys");
});

test("an answer goes by the screen: what its program calls a question but does not show as one gets nothing", async () => {
  const { socket, calls } = askingCore({ ...ASKS, kind: "question" });
  const dt = connect({ hc: { socket } });
  expect(await codeOf(dt.agents.answer("t3", "yes"))).toBe("person_only");
  expect(calls).toContain("terminal.read");
  expect(calls).not.toContain("terminal.send");
});
