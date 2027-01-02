import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { AcceptRefused, markAccept, markApproval } from "@doriface/protocol";
import { join } from "node:path";
import { acceptOver } from "../../apps/host/src/accept-prompt.ts";
import { lookOver } from "../../apps/host/src/person-only.ts";
import { FakeRelay } from "../../apps/host/src/testing/fake-relay.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";

const AGENT = join(import.meta.dir, "../../apps/host/src/testing/trust-agent.ts");
const YES = "Yes, I trust this folder";
let mesh: Mesh | undefined;
setDefaultTimeout(30_000);
let fake: FakeRelay | undefined;

// Two real hosts: a's core sends the keys of an accept, and b's own host judges them before its core gets them (#5574).
scenario("a prompt on another mesh member, accepted by its option's label", ["join", "sync"], () => {
  let a: HcConnection;
  const call = (method: Parameters<HcConnection["callByName"]>[0], params: object) => a.callByName(method, params);
  const look = lookOver(call);
  const accept = (terminal: string, label: string) => acceptOver(call, terminal, { labels: [label] }, undefined);
  /** An agent on b that asks whether to trust a folder, started from a. */
  const asking = async (name: string): Promise<string> => {
    const argv = [process.execPath, AGENT, "redraws"];
    const { address } = await a.call("terminal.run", { argv, name, on: "b", outlive_parent: true });
    await mesh?.until(`${name} asks`, async () => (await a.call("terminal.get", { terminal: address })).status != null);
    return address;
  };

  beforeAll(async () => {
    fake = process.env["DORIFACE_RELAY_DIR"] === undefined ? new FakeRelay() : undefined;
    mesh = await startMesh({ names: ["a", "b"], ...(fake === undefined ? {} : { relayUrl: fake.url }) });
    await mesh.join("a", "b");
    await untilFullMesh(mesh, ["a", "b"]);
    a = await mesh.core("a");
  }, 300_000);

  afterAll(async () => {
    const receipt = await mesh?.dispose();
    await fake?.stop();
    expect([receipt?.alive, receipt?.listening]).toEqual([[], []]);
  }, TEARDOWN_MS);

  test("goes in from a in a terminal an agent opened, and another label does not", async () => {
    const terminal = await asking("trusts");
    await expect(call("terminal.keys", { terminal, keys: ["down", "enter"] })).rejects.toMatchObject({
      kind: "person_only",
    });
    await expect(accept(terminal, "Yes")).rejects.toMatchObject({ code: "option_missing" });
    expect(await look.screen(terminal)).toContain(" ❯ No, exit");
    expect(await accept(terminal, YES)).toEqual({ terminal, labels: [YES] });
    expect(await look.screen(terminal)).toContain("● Trusted");
  });

  test("is refused by b itself in a person's terminal, whatever a sends", async () => {
    const terminal = await asking("opened-0a1b2c");
    await expect(accept(terminal, YES)).rejects.toBeInstanceOf(AcceptRefused);
    const approval = markApproval(await look.terminal(terminal), await look.screen(terminal));
    if (approval === undefined) throw new Error("no question stands there");
    const mark = markAccept(approval, [YES]);
    await expect(call("terminal.keys", { terminal, keys: ["down", "enter"], accept: mark })).rejects.toMatchObject({
      kind: "person_only",
    });
    expect(await look.screen(terminal)).toContain(" ❯ No, exit");
  });
});
