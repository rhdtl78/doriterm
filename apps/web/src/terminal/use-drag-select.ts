import type { PinnedRange } from "@wterm/dom";
import type { WTerm } from "@wterm/react";
import { useEffect, useEffectEvent } from "react";
import { currentPlatform } from "../keys/trigger.ts";
import { holdSelection, releaseSelection } from "./held-selection.ts";

/** The most a drag past an edge scrolls in one frame, in px: about the pace of a browser's own drag. */
const EDGE_SCROLL_PX = 80;

/** What a press takes: a drag goes on by characters from a single click, by words from a double, by lines from a triple. */
const unitOf = (clicks: number): "edge" | "word" | "line" => (clicks < 2 ? "edge" : clicks === 2 ? "word" : "line");

/**
 * Selects with the mouse: the press pins what is drawn under the pointer to its cells, the drag reaches from there to the
 * pointer, and the view holds that text from the moment it was reached (held-selection.ts). So output that redraws or
 * scrolls the lines meanwhile changes nothing (#5109, #5153), and the document keeps no selection that would stop an
 * input method from composing (#592). Past the top or bottom edge the view scrolls on for as long as the pointer is
 * there; past either side, the drag stops at the edge of the row at the pointer's height. A selection holds at most the
 * thousand lines the terminal keeps drawn for one, and stops there.
 *
 * The press is cancelled only once the pin stands; without one it is left to the browser, as it was before, so a drag
 * can never do worse than that. A cancelled press gives the browser no selection of its own: that one is tied to the
 * rows' text nodes, which each redraw replaces. With Shift this selects whatever the program asked of the mouse, as in
 * Ghostty and xterm; without, a program that takes the mouse gets the press. A drag takes the keyboard from whatever had
 * it outside the terminal, and from the terminal's own field once it moves, as a drag of the browser's own rows did.
 * `onClick` hears of a press that ends where it began: with the keyboard here already, no focus event tells of it.
 * Alt is wterm's rectangle, and a Ctrl or Cmd press on a link never gets here (terminal-links.tsx).
 */
export function useDragSelect(wt: WTerm | null, onClick: () => void): void {
  const clicked = useEffectEvent(onClick);
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const doc = element.ownerDocument;
    let unit: ReturnType<typeof unitOf> = "edge";
    let press: PinnedRange | null = null;
    let at = { x: 0, y: 0 };
    let frame = 0;
    let multiClick = false;
    let wheeled = false;
    let moved = false;

    const extend = (): void => {
      // First where the pointer is: on a canvas that brings the rows up to date, and the press is read from those.
      // Sideways, outside the box, the nearest row keeps the pointer's height and the range stops at its edge.
      const to = press === null ? null : wt.drawnUnit(at.x, at.y, unit, true, true, press);
      const from = press?.range() ?? null;
      if (from === null || to === null) return;
      const range = doc.createRange();
      const first = from.compareBoundaryPoints(Range.START_TO_START, to) <= 0 ? from : to;
      const last = from.compareBoundaryPoints(Range.END_TO_END, to) >= 0 ? from : to;
      range.setStart(first.startContainer, first.startOffset);
      range.setEnd(last.endContainer, last.endOffset);
      if (range.collapsed) releaseSelection(element);
      else holdSelection(element, range);
    };
    const scrollAtEdge = (): void => {
      frame = 0;
      const { top, bottom } = element.getBoundingClientRect();
      const past = at.y < top ? at.y - top : at.y > bottom ? at.y - bottom : 0;
      const before = element.scrollTop;
      element.scrollTop += Math.max(-EDGE_SCROLL_PX, Math.min(EDGE_SCROLL_PX, 2 * past));
      if (element.scrollTop === before) return;
      extend();
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const stop = (): void => {
      press?.dispose();
      press = null;
      cancelAnimationFrame(frame);
      frame = 0;
      wheeled = false;
      moved = false;
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("scroll", onScroll);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp, true);
    };
    const reach = (event: MouseEvent): void => {
      // Output that moves under a pointer at rest is not reached.
      if (event.clientX === at.x && event.clientY === at.y) return;
      at = { x: event.clientX, y: event.clientY };
      if (!moved) {
        moved = true;
        // A drag takes the keyboard from the terminal's own field too, as a press on the rows did; a click leaves it.
        const active = doc.activeElement;
        if (active instanceof HTMLElement && element.contains(active) && active !== doc.body) active.blur();
      }
      extend();
    };
    const onWheel = (): void => void (wheeled = true);
    // What the wheel brings under a pointer at rest is, once its rows are drawn.
    const onScroll = (): void => {
      if (wheeled) requestAnimationFrame(extend);
    };
    const onMove = (event: MouseEvent): void => {
      // The button was let go outside the window.
      if ((event.buttons & 1) === 0) return stop();
      reach(event);
      if (frame === 0) frame = requestAnimationFrame(scrollAtEdge);
    };
    const onUp = (event: MouseEvent): void => {
      if (event.button !== 0) return;
      reach(event);
      // Told at the release: what it sets off may change the size of the cells under the pointer.
      if (!moved) clicked();
      stop();
    };
    const onDown = (event: MouseEvent): void => {
      stop();
      multiClick = false;
      if (event.button !== 0 || event.altKey || opensMenu(event) || onScrollbar(element, event)) return;
      unit = unitOf(event.detail);
      const nearest = unit === "edge";
      const live = event.shiftKey || !wt.bridge?.mouseTracking?.();
      const range = wt.drawnUnit(event.clientX, event.clientY, unit, nearest, live);
      if (range === null) return;
      // Cancel the press only once the pin stands: without one the browser selects as it always did.
      const pinned = wt.pinRange(range, () => undefined, true);
      // A plain drag is left to the browser unless its press pins. A double or triple click holds the word or line it
      // was drawn over, as it did before, even when the frame under it has moved on (#5109).
      if (pinned === null && unit === "edge") return;
      press = pinned;
      event.preventDefault();
      letGo(element);
      multiClick = event.detail >= 2;
      at = { x: event.clientX, y: event.clientY };
      if (!range.collapsed) holdSelection(element, range);
      element.addEventListener("wheel", onWheel, { passive: true });
      element.addEventListener("scroll", onScroll);
      window.addEventListener("mousemove", onMove);
      // Before the terminal's own listeners, which copy what is held.
      window.addEventListener("mouseup", onUp, true);
    };
    // wterm selects a word or line of its own on the click that ends a double or triple click.
    const onMultiClick = (event: MouseEvent): void => {
      if (multiClick && event.detail >= 2) event.preventDefault();
    };
    element.addEventListener("mousedown", onDown, { capture: true });
    element.addEventListener("click", onMultiClick, { capture: true });
    window.addEventListener("blur", stop);
    return () => {
      stop();
      element.removeEventListener("mousedown", onDown, { capture: true });
      element.removeEventListener("click", onMultiClick, { capture: true });
      window.removeEventListener("blur", stop);
    };
  }, [wt]);
}

/** Ctrl and a click are a Mac's right click. */
const opensMenu = (event: MouseEvent): boolean => event.ctrlKey && currentPlatform() === "mac";

const onScrollbar = (element: HTMLElement, event: MouseEvent): boolean =>
  event.target === element &&
  event.clientX >= element.getBoundingClientRect().left + element.clientLeft + element.clientWidth;

/** What the cancelled press would have done to the page: whatever was selected or focused outside `element` is let go. */
function letGo(element: HTMLElement): void {
  const doc = element.ownerDocument;
  const selection = doc.getSelection();
  if (selection !== null && !selection.isCollapsed) selection.removeAllRanges();
  const active = doc.activeElement;
  if (active instanceof HTMLElement && !element.contains(active)) active.blur();
}
