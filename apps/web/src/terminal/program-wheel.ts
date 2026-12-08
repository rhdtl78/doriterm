import type { WTerm } from "@wterm/react";
import { useEffect } from "react";

/**
 * Chromium's pixels for one line of a notched wheel. On macOS it multiplies the system's accelerated line count by 40
 * (`components/input/web_input_event_builders_mac.mm`), so a slow notch arrives as about 4 px and a quick spin as
 * hundreds; elsewhere a notch is about 100-120 px with no acceleration.
 */
const PIXELS_PER_LINE = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac") ? 40 : 120;

/** How far above the end of history WTerm still counts as the live end, where it reports a wheel (`input.js`). */
const LIVE_END_TOLERANCE = 5;

/** The mouse encodings WTerm writes a report in; under any other it reports nothing. */
const REPORTED_ENCODINGS = new Set(["sgr", "sgr-pixels", "x10", "utf8", "urxvt"]);

/**
 * The last 1-based cell an encoding can name, as WTerm drops a report past it: x10 writes a cell as one byte + 32,
 * which past 95 is not ASCII and needs `onBinary` to be sent, and stops at 223; utf8 stops at 2015.
 */
function lastCell(encoding: string, binary: boolean): number {
  if (encoding === "x10") return binary ? 223 : 95;
  return encoding === "utf8" ? 2015 : Number.POSITIVE_INFINITY;
}

/**
 * Scales the wheel reports a program that tracks the mouse receives (#3607). WTerm reports each wheel event once,
 * whatever its size, so a quick spin scrolled a program no further than a slow notch and Scroll sensitivity never
 * reached it. Each event is worth at least one report, or its accelerated line count when larger, times the sensitivity;
 * fractions carry over to the next event in the same direction, and one event sends at most a screenful. The event
 * itself is the first report, and extra ones go to the renderer as copies of it, as touch-wheel.ts sends a swipe's
 * notches. Wheels WTerm does not report (into history, Shift+wheel over history, past the grid or the cells its mouse
 * encoding can name, horizontal), read-only browsing and the notches this page sends itself are left alone.
 */
export function useProgramWheel(wt: WTerm | null, multiplier: number, browsing: boolean): void {
  useEffect(
    () => (wt === null || browsing ? undefined : attachProgramWheel(wt, multiplier)),
    [wt, multiplier, browsing],
  );
}

/** Whether WTerm reports this wheel to the program, by the checks its `handleMouse` makes before it encodes one. */
function reportedToProgram(
  event: WheelEvent,
  { element, onBinary }: Pick<WTerm, "element" | "onBinary">,
  bridge: NonNullable<WTerm["bridge"]>,
): boolean {
  const encoding = bridge.mouseEncoding?.() ?? (bridge.mouseSgr?.() ? "sgr" : null);
  const max = element.scrollHeight - element.clientHeight;
  const row = element.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect();
  const cellWidth = Number.parseFloat(element.style.getPropertyValue("--term-cell-width"));
  if (
    (bridge.mouseTracking?.() ?? 0) === 0 ||
    encoding === null ||
    !REPORTED_ENCODINGS.has(encoding) ||
    event.deltaY === 0 ||
    Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
    (max > 0 && (event.shiftKey || max - element.scrollTop > LIVE_END_TOLERANCE)) ||
    row === undefined ||
    !(cellWidth > 0)
  )
    return false;
  const x = event.clientX - row.left;
  const y = event.clientY - row.top;
  if (x < 0 || x >= cellWidth * bridge.getCols() || y < 0 || y >= row.height * bridge.getRows()) return false;
  if (encoding === "sgr-pixels") return true;
  const last = lastCell(encoding, onBinary !== null);
  return Math.floor(x / cellWidth) + 1 <= last && Math.floor(y / row.height) + 1 <= last;
}

/** Wires one terminal for the scaling the hook above describes and returns what unwires it. */
export function attachProgramWheel(
  wt: Pick<WTerm, "element" | "bridge" | "onBinary">,
  multiplier: number,
  pixelsPerLine = PIXELS_PER_LINE,
): () => void {
  const { element } = wt;
  let owed = 0;
  let direction = 0;
  const wheel = (event: WheelEvent): void => {
    if (!event.isTrusted) return;
    // Read deltaMode first: some browsers expose deltas in different units when it goes unread.
    const mode = event.deltaMode;
    const { deltaY } = event;
    const bridge = wt.bridge;
    if (bridge === null || !reportedToProgram(event, wt, bridge)) {
      owed = 0;
      direction = 0;
      return;
    }
    if (Math.sign(deltaY) !== direction) {
      direction = Math.sign(deltaY);
      owed = 0;
    }
    const lines = mode === WheelEvent.DOM_DELTA_PIXEL ? Math.max(1, Math.abs(deltaY) / pixelsPerLine) : 1;
    owed += lines * multiplier;
    const whole = Math.floor(owed);
    owed -= whole;
    const reports = Math.min(whole, bridge.getRows());
    if (reports === 0) {
      event.stopImmediatePropagation();
      event.preventDefault();
      return;
    }
    const copy: WheelEventInit = {
      deltaY,
      deltaMode: mode,
      clientX: event.clientX,
      clientY: event.clientY,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      bubbles: true,
      cancelable: true,
    };
    for (let report = 1; report < reports; report++) element.dispatchEvent(new WheelEvent("wheel", copy));
  };
  element.addEventListener("wheel", wheel, { capture: true, passive: false });
  return () => element.removeEventListener("wheel", wheel, true);
}
