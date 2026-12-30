import { type RefObject, useEffect, useState } from "react";

export interface ScrollEdges {
  /** Content is scrolled past the start edge. */
  readonly start: boolean;
  /** Content continues past the end edge. */
  readonly end: boolean;
}

/** Which edges of a horizontally scrolling box hide content. A pixel of slack absorbs fractional scroll positions. */
export function scrollEdges(box: {
  readonly scrollLeft: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}): ScrollEdges {
  return { start: box.scrollLeft > 1, end: box.scrollLeft + box.clientWidth < box.scrollWidth - 1 };
}

export const NO_EDGES: ScrollEdges = { start: false, end: false };

/**
 * Tracks what `read` says of the element's edges as it scrolls and as it or its content resizes. While `enabled` is
 * false nothing is watched and no edge hides content; a new `key` watches the element's children afresh.
 */
export function useEdges(
  ref: RefObject<HTMLElement | null>,
  read: (element: HTMLElement) => ScrollEdges,
  enabled = true,
  key = "",
): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>(NO_EDGES);
  useEffect(() => {
    if (!enabled) {
      setEdges(NO_EDGES);
      return undefined;
    }
    const element = ref.current;
    if (element === null) return undefined;
    const update = (): void => {
      const next = read(element);
      setEdges((current) => (current.start === next.start && current.end === next.end ? current : next));
    };
    update();
    element.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(element);
    for (const child of element.children) resize.observe(child);
    return () => {
      element.removeEventListener("scroll", update);
      resize.disconnect();
    };
  }, [ref, read, enabled, key]);
  return enabled ? edges : NO_EDGES;
}

/** Tracks {@link scrollEdges} of the element. */
export const useScrollEdges = (ref: RefObject<HTMLElement | null>): ScrollEdges => useEdges(ref, scrollEdges);
