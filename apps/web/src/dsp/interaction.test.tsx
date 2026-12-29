import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, memo } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, expect, test } from "bun:test";
import type { DspNode } from "./document.ts";
import { SurfaceProvider, useSurface, type SurfaceAccess } from "./interaction.tsx";

const registered = !GlobalRegistrator.isRegistered;
if (registered) GlobalRegistrator.register();
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});

const BLOBS = new Map();
const send = (): void => undefined;
const treeWith = (note: string): DspNode => ({
  id: "s1",
  k: "col",
  p: {},
  c: [
    {
      id: "form",
      k: "el",
      p: { tag: "form" },
      c: [{ id: "note", k: "el", p: { tag: "input", type: "radio", name: "note", value: note, checked: true }, c: [] }],
    },
  ],
});

test("an update of the tree draws nothing anew that only uses the surface, and a press reads the newest tree (#5212)", () => {
  let draws = 0;
  let surface: SurfaceAccess | null = null;
  const Fold = memo(function Fold() {
    draws += 1;
    surface = useSurface();
    return null;
  });
  const root = createRoot(document.createElement("div"));
  const show = (note: string): void =>
    act(() =>
      root.render(
        <SurfaceProvider root={treeWith(note)} blobs={BLOBS} send={send}>
          <Fold />
        </SurfaceProvider>,
      ),
    );
  show("first");
  const before = draws;
  show("second");
  expect(draws).toBe(before);
  expect(JSON.stringify((surface as SurfaceAccess | null)?.valuesAt("note"))).toContain("second");
  act(() => root.unmount());
});
