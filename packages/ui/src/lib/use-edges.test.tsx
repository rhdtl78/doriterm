import { expect, test } from "bun:test";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { createDomHarness, createEvent, FakeResizeObserver } from "../components/scroll-area-test-harness.ts";
import { type ScrollEdges, useEdges } from "./scroll-edges.ts";

const watching = () => FakeResizeObserver.instances.filter((each) => !each.disconnected);

test("the edges are read again when the box or its content resizes and as it scrolls, and nothing is watched while they are off", async () => {
  const dom = createDomHarness();
  const root = createRoot(document.createElement("div"));
  let now: ScrollEdges = { start: false, end: true };
  let shown: ScrollEdges | undefined;
  const box = createRef<HTMLDivElement>();
  const read = (): ScrollEdges => now;
  function Strip({ enabled }: { readonly enabled: boolean }) {
    shown = useEdges(box, read, enabled);
    return (
      <div ref={box}>
        <span />
        <span />
      </div>
    );
  }
  try {
    await act(() => root.render(<Strip enabled />));
    expect(shown).toEqual({ start: false, end: true });
    expect(watching().map((each) => each.observed.size)).toEqual([3]);
    now = { start: true, end: false };
    await act(() => watching()[0]?.trigger());
    expect(shown).toEqual({ start: true, end: false });
    now = { start: true, end: true };
    await act(() => void box.current?.dispatchEvent(createEvent("scroll") as unknown as Event));
    expect(shown).toEqual({ start: true, end: true });
    await act(() => root.render(<Strip enabled={false} />));
    expect(shown).toEqual({ start: false, end: false });
    expect(watching()).toHaveLength(0);
  } finally {
    await act(() => root.unmount());
    dom.teardown();
  }
});
