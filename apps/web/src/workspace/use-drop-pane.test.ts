import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, createElement, createRef, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "bun:test";
import type { LayoutTab } from "../layout/layout-model.ts";
import { useDropPane, writableDrops } from "./use-drop-pane.ts";

const tab = (key: string, machine: string | null, addresses: readonly string[]): LayoutTab => ({
  key,
  id: key,
  space: "s",
  spaceKey: "space:s",
  machine,
  name: "",
  root: { children: [], id: key, type: "row" },
  panes: addresses.map((address, index) => ({ id: `${key}-p${index}`, address, mod: null, props: null })),
  readOnly: null,
  pinned: false,
  transient: false,
});

test("a drop waits for its machine's layout to take edits, and one whose pane is gone is let go", () => {
  const tabs = [tab("here", null, ["t1"]), tab("box", "box", ["box/t2", "box/t3"])];
  const pending = ["t1", "box/t2", "gone"];
  expect(writableDrops(pending, tabs, (machine) => machine === null)).toEqual({ now: ["t1"], gone: ["gone"] });
  expect(writableDrops(pending, tabs, () => true)).toEqual({ now: ["t1", "box/t2"], gone: ["gone"] });
  expect(writableDrops(pending, tabs, () => false)).toEqual({ now: [], gone: ["gone"] });
});

test("two requests for an unwritable pane wait without rendering, then write once when the layout loads", async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const tabs = [tab("here", null, ["t1"])];
  const ref = createRef<(address: string) => void>();
  let renders = 0;
  let writes = 0;
  function Screen({ writable }: { readonly writable: boolean }) {
    renders++;
    const drop = useDropPane(
      tabs,
      () => ({
        readOnly: writable ? null : "loading",
        edit: async () => {
          writes++;
          return true;
        },
      }),
      () => undefined,
      () => () => undefined,
    );
    useImperativeHandle(ref, () => drop, [drop]);
    return null;
  }
  try {
    await act(async () => root.render(createElement(Screen, { writable: false })));
    const original = renders;
    await act(async () => {
      ref.current?.("t1");
      ref.current?.("t1");
    });
    expect(writes).toBe(0);
    expect(renders).toBe(original);
    await act(async () => root.render(createElement(Screen, { writable: true })));
    await act(async () => root.render(createElement(Screen, { writable: true })));
    expect(writes).toBe(1);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  }
});
