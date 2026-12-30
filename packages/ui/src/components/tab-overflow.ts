import type { RefObject } from "react";
import { NO_EDGES, type ScrollEdges, useEdges } from "../lib/scroll-edges.ts";

/**
 * Which sides of a horizontal tab scroller hide overflowed tabs, given the width its tabs need, with a 1 px tolerance
 * for sub-pixel rounding.
 */
export function overflowSides(scrollLeft: number, needed: number, clientWidth: number): ScrollEdges {
  if (clientWidth <= 0 || needed <= clientWidth + 1) return NO_EDGES;
  return {
    start: scrollLeft > 1,
    end: scrollLeft + clientWidth < needed - 1,
  };
}

/**
 * The width the scroller's tabs need: its last tab's layout end (offsetLeft counts the scroller's start padding, as the
 * scroller is positioned) plus its end padding. Not its scrollWidth, which also counts the hit area a coarse pointer
 * grows past the last tab's Close, so one tab on a tablet read as overflowing (#2872); and layout boxes, not client
 * rects, so a tab arriving at 0.97 scale or a dragged tab's translate does not move the answer.
 */
function tabsWidth(scroller: HTMLElement): number {
  const items = scroller.querySelectorAll<HTMLElement>("[data-tab-id]");
  const last = items[items.length - 1];
  if (last === undefined) return 0;
  return last.offsetLeft + last.offsetWidth + Number.parseFloat(getComputedStyle(scroller).paddingRight);
}

const tabEdges = (scroller: HTMLElement): ScrollEdges =>
  overflowSides(scroller.scrollLeft, tabsWidth(scroller), scroller.clientWidth);

/** Tracks which horizontal edges of `scroller` overflow as it scrolls, resizes, or changes children. */
export const useTabOverflow = (
  scroller: RefObject<HTMLElement | null>,
  enabled: boolean,
  layoutKey: string,
): ScrollEdges => useEdges(scroller, tabEdges, enabled, layoutKey);
