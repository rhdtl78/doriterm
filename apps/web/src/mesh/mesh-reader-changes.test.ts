import { meshStatus } from "@doriface/host";
import { meshFixture } from "@doriface/host/testing";
import { type JsonValue, type MachineView, MESH_APPROVAL_DOC, MESH_STATUS_DOC } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { type MeshCalls, MeshReader } from "./mesh-reader.ts";

const status = meshStatus(
  meshFixture(new Date("2026-11-03T12:00:00.000Z")).sources,
  new Date("2026-11-03T12:00:00.000Z"),
);

const machine = (name: string): MachineView => ({
  name,
  state: "connected",
  host: name,
  id: `${name}-id`,
  target: "ssh build@10.0.0.2",
  version: "0.1.17",
});

function reading() {
  const asked: string[] = [];
  const windows: (() => void)[] = [];
  const connected = [machine("a"), machine("b")];
  const calls: MeshCalls = {
    doc: async (name, on) => {
      if (on !== undefined && name === MESH_STATUS_DOC) asked.push(on);
      return { value: name === MESH_APPROVAL_DOC ? null : (status as unknown as JsonValue), version: 1 };
    },
    setDoc: async () => undefined,
    machines: async () => [...connected],
  };
  const reader = new MeshReader(
    calls,
    (read) => read,
    (run) => {
      windows.push(run);
      return () => void windows.splice(windows.indexOf(run), 1);
    },
  );
  return { reader, asked, windows, connected };
}

const flush = () => Bun.sleep(0);

test("a change reads again only the machine it names, and one of this core reads none (#5583)", async () => {
  const { reader, asked, windows } = reading();
  await reader.refresh();
  expect(asked).toEqual(["a", "b"]);

  asked.length = 0;
  reader.changed("b");
  await flush();
  expect(asked).toEqual(["b"]);

  windows.shift()?.();
  asked.length = 0;
  reader.changed(null);
  await flush();
  expect(asked).toEqual([]);
});

test("a burst of changes is read once when it starts and once at the end of the window (#5583)", async () => {
  const { reader, asked, windows } = reading();
  await reader.refresh();
  asked.length = 0;

  reader.changed("a");
  await flush();
  for (let change = 1; change < 40; change++) reader.changed("a");
  await flush();
  expect(asked).toEqual(["a"]);

  windows.shift()?.();
  await flush();
  expect(asked).toEqual(["a", "a"]);

  windows.shift()?.();
  expect(windows).toEqual([]);
});

test("a view that closes leaves no window waiting (#5583)", async () => {
  const { reader, windows } = reading();
  const close = reader.subscribe(() => undefined);
  reader.changed("a");
  reader.changed("a");
  await flush();
  close();
  expect(windows).toEqual([]);
});

test("a machine that was away is read again when it is back (#5583)", async () => {
  const { reader, asked, windows, connected } = reading();
  await reader.refresh();

  const back = connected.pop() ?? machine("b");
  reader.changed(null);
  await flush();
  windows.shift()?.();
  connected.push(back);
  asked.length = 0;
  reader.changed(null);
  await flush();
  expect(asked).toEqual(["b"]);
});
