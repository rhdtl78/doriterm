import type { ByteLink } from "@doriface/client";
import { type AcceptMark, markAccept, markApproval } from "@doriface/protocol";
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { coreLook } from "./core-look.ts";
import { memberLink } from "./member-link.ts";
import { HcPipe } from "./hc-pipe.ts";
import type { Link } from "./link.ts";
import { openOnCore } from "./mesh/hc-machines.ts";
import { lookOver } from "./person-only.ts";
import { createHcSession, type HcSession } from "./testing/hc-session.ts";

setDefaultTimeout(30_000);
let session: HcSession;
beforeAll(() => {
  session = createHcSession("doriface-core-look-test");
});
afterAll(async () => {
  await session.dispose();
});
const hc = async (...args: readonly string[]): Promise<string> => {
  const child = Bun.spawn([session.hc, ...args], { env: session.env, stdout: "pipe", stderr: "inherit" });
  const said = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  return said;
};

/** Settles once the terminal's screen holds `text`, whenever that was drawn. */
async function shows(terminal: string, text: string, deadline = performance.now() + 10_000): Promise<void> {
  if ((await hc("read", terminal)).includes(text)) return;
  if (performance.now() > deadline) throw new Error(`${terminal} does not show ${text}`);
  return shows(terminal, text, deadline);
}

const PERMISSION = join(
  import.meta.dir,
  "../../../packages/protocol/src/testing/claude-screens/2.1.356-200x120-bash-1lines-no-phone-yet.txt",
);

test("a terminal of the real core is looked at as it stands, over one line that ends with the look", async () => {
  const asks = `printf '\\033]7501;state=blocked:kind=question:app=claude-code\\033\\\\'; cat '${PERMISSION}'; sleep 60`;
  await hc("run", "--bg", "--name", "asks", "--", "sh", "-c", asks);
  await hc("run", "--bg", "--name", "shell", "--", "sh", "-c", "echo ready; sleep 60");
  await shows("asks", "esc to cancel");
  await shows("shell", "ready");
  const look = coreLook({ hc: session.hc, session: session.name, env: session.env });
  expect(await Promise.all([look.asksPerson("asks"), look.asksPerson("shell")])).toEqual([true, false]);
  await expect(look.asksPerson("nobody")).rejects.toThrow();
  await look.stop();
  expect(look.kill()).toEqual([]);
  await expect(look.asksPerson("shell")).rejects.toThrow("stopping");
});

/** The host's end of a line, as the client library takes one. */
const asClients = (link: Link): ByteLink => ({
  send: (bytes) => void link.send(bytes),
  onData: (listener) => {
    link.onData(listener);
    return () => undefined;
  },
  onClose: (listener) => {
    link.onClose(() => listener(undefined));
    return () => undefined;
  },
  close: () => link.close(),
});

test("on the real core, the keys of a call from another machine end where a permission is drawn", async () => {
  const target = { hc: session.hc, session: session.name, env: session.env };
  const clear = "printf '\\033[2J\\033[H'";
  const asksAfterOne = `stty raw -echo; echo ready; head -c 1 >/dev/null; ${clear}; cat '${PERMISSION}'; head -c 1; echo taken`;
  await hc("run", "--bg", "--name", "later", "--", "sh", "-c", `${asksAfterOne}; sleep 60`);
  await hc("run", "--bg", "--name", "takes", "--", "sh", "-c", "stty raw -echo; echo ready; head -c 3; sleep 60");
  await shows("later", "ready");
  await shows("takes", "ready");
  const look = coreLook(target);
  const drawn = () => shows("later", "esc to cancel");
  const connect = (pause?: () => Promise<void>) => {
    const pipe = new HcPipe({ ...target, log: () => undefined });
    const rules = { asksPerson: look.asksPerson, accepts: look.accepts, press: look.press, pause };
    return openOnCore(asClients(memberLink(pipe, rules, () => undefined)), target);
  };
  const [first, second] = await Promise.all([connect(drawn), connect()]);
  const ended = first.callByName("terminal.keys", { terminal: "later", keys: ["enter", "1", "enter"] });
  await expect(ended).rejects.toThrow("1 of 3 keys went in");
  const pressed = second.callByName("terminal.keys", { terminal: "takes", keys: ["a", "b", "c"] });
  expect(await pressed).toMatchObject({ turn: expect.any(Number) });
  await shows("takes", "abc");
  expect(await hc("read", "later")).not.toContain("taken");
  first.close();
  second.close();
  await look.stop();
});

test("on the real core, a trust question takes the marked option's keys from another machine, and nothing else", async () => {
  const target = { hc: session.hc, session: session.name, env: session.env };
  const agent = join(import.meta.dir, "testing/trust-agent.ts");
  const names = ["trusts", "opened-0a1b"];
  await Promise.all(names.map((name) => hc("run", "--bg", "--name", name, "--", process.execPath, agent)));
  await Promise.all(names.map((name) => shows(name, "esc to cancel")));
  const look = coreLook(target);
  const pipe = new HcPipe({ ...target, log: () => undefined });
  const far = await openOnCore(asClients(memberLink(pipe, look, () => undefined)), target);
  const there = lookOver((method, params) => far.callByName(method, params));
  const markOf = async (terminal: string): Promise<AcceptMark> => {
    const approval = markApproval(await there.terminal(terminal), await there.screen(terminal));
    if (approval === undefined) return markOf(terminal);
    return markAccept(approval, ["Yes, I trust this folder"]);
  };
  const press = (terminal: string, accept: unknown, ...keys: readonly string[]) =>
    far.callByName("terminal.keys", { terminal, keys, accept });
  const mark = await markOf("trusts");
  await expect(press("trusts", undefined, "down", "enter")).rejects.toMatchObject({ kind: "person_only" });
  await expect(press("trusts", mark, "enter")).rejects.toMatchObject({ kind: "not_open" });
  await expect(press("trusts", { ...mark, prompt: "1.0.0" }, "down", "enter")).rejects.toMatchObject({
    kind: "not_open",
  });
  await expect(press("opened-0a1b", await markOf("opened-0a1b"), "down", "enter")).rejects.toMatchObject({
    kind: "person_only",
  });
  expect(await hc("read", "trusts")).toContain(" ❯ No, exit");
  await expect(press("trusts", mark, "down", "enter")).rejects.toMatchObject({ kind: "not_open" });
  await press("trusts", mark, "down");
  await shows("trusts", " ❯ Yes, I trust this folder");
  await press("trusts", mark, "enter");
  await shows("trusts", "● Trusted");
  expect(await hc("read", "opened-0a1b")).toContain(" ❯ No, exit");
  far.close();
  await look.stop();
});

const noop = async () => undefined;
const plain = (value: object) =>
  new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", ...value })}
`);

test("on the real core, nothing follows a hello it does not take", async () => {
  await hc("run", "--bg", "--name", "quiet", "--", "sh", "-c", "stty raw -echo; echo ready; cat");
  await shows("quiet", "ready");
  const pipe = new HcPipe({ hc: session.hc, session: session.name, env: session.env, log: () => undefined });
  const link = memberLink(pipe, { asksPerson: async () => false, accepts: noop, press: noop }, () => undefined);
  const ended = Promise.withResolvers<void>();
  let said = "";
  link.onData((bytes) => void (said += new TextDecoder().decode(bytes)));
  link.onClose(() => ended.resolve());
  void link.send(plain({ id: 0, method: "hello", params: { framed: true, generation: 2 } }));
  await link.send(plain({ id: 1, method: "terminal.keys", params: { terminal: "quiet", keys: ["x"] } }));
  await ended.promise;
  expect(said).toContain('"error"');
  await hc("keys", "quiet", "y");
  await shows("quiet", "y\n");
  expect(await hc("read", "quiet")).not.toContain("x");
});
