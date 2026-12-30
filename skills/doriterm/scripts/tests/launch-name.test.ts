// hc records no opener: a launch that nothing else would show to be an agent's gets a name (src/launch-name.ts).
import { expect, test } from "bun:test";
import { hcClient } from "../src/hc/client.ts";
import type { Raw } from "../src/json.ts";
import { runTerminal } from "../src/terminals.ts";
import { openedByAgent } from "../src/vendor/person-asked/index.ts";

const launches = () => {
  const sent: Raw[] = [];
  const rpc = async (_: string, params: Raw = {}) => {
    sent.push(params);
    return { address: "t9" };
  };
  return { rpc, sent };
};
const NAMED = /^spawned-[0-9a-f]{12}$/;

test("one without a name gets one, by which it is an agent's, also from a terminal", async () => {
  const { rpc, sent } = launches();
  await runTerminal(rpc, ["claude"]);
  await runTerminal(rpc, ["claude"], { noParent: true }, "t1");
  await runTerminal(rpc, ["claude"], {}, "t1");
  await runTerminal(rpc, ["claude"], { parent: "t2" });
  await hcClient(rpc)
    .terminal.run({ argv: ["claude"] })
    .catch(() => undefined);
  expect(sent.map(({ name }) => name)).toEqual(sent.map(() => expect.stringMatching(NAMED)));
  expect(sent).toHaveLength(5);
  for (const { name } of sent)
    expect(openedByAgent({ name: String(name), template: "claude", argv: ["claude"] })).toBe(true);
});

test("one that has a name keeps it", async () => {
  const { rpc, sent } = launches();
  await runTerminal(rpc, ["claude"], { name: "review" });
  await runTerminal(rpc, ["claude"], { name: "build", parent: "t2" });
  expect(sent.map(({ name, parent }) => [name, parent])).toEqual([
    ["review", undefined],
    ["build", "t2"],
  ]);
});
