import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { type Settle, useSettle } from "./drag-settle.ts";
import { createDomHarness } from "./scroll-area-test-harness.ts";

test("a dropped item waits one frame where it was let go, eases into its slot, and is done", async () => {
  const dom = createDomHarness();
  // The hook asks the window for its frames and timers.
  const { requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout } = globalThis;
  Object.assign(window, { requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout });
  const root = createRoot(document.createElement("div"));
  const drawn: { settle: Settle | null; drop: (settle: Settle) => void } = { settle: null, drop: () => undefined };
  function Item() {
    const [settle, setSettle] = useSettle();
    Object.assign(drawn, { settle, drop: setSettle });
    return null;
  }
  try {
    await act(() => root.render(<Item />));
    await act(() => drawn.drop({ id: "a", offset: 31, running: false }));
    expect(drawn.settle).toEqual({ id: "a", offset: 31, running: false });
    await act(() => dom.flushRaf());
    expect(drawn.settle).toEqual({ id: "a", offset: 31, running: true });
    await act(() => dom.advanceMs(199));
    expect(drawn.settle).not.toBeNull();
    await act(() => dom.advanceMs(1));
    expect(drawn.settle).toBeNull();
  } finally {
    await act(() => root.unmount());
    dom.teardown();
  }
});
