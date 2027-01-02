import type { PointerEvent as ReactPointerEvent } from "react";

/** Pointer travel before a press becomes a drag; less is still a click. */
const DRAG_THRESHOLD_PX = 4;
/** On touch a swipe scrolls; a press held this long lifts what is under it instead. */
const TOUCH_HOLD_MS = 300;
const TOUCH_SLOP_PX = 8;

export interface PressHandlers {
  /** Whether a touch has to be held before it drags; a swipe that comes first ends the press. */
  readonly hold: boolean;
  /** A held touch has lifted what it pressed; it has not moved yet. */
  readonly onLift?: () => void;
  /** Each move once the press is a drag. */
  readonly onMove: (event: PointerEvent) => void;
  readonly onDrop: (event: PointerEvent) => void;
  /** A held touch was let go where it was; after onEnd, so what it opens is not taken for part of the press. */
  readonly onHoldRelease?: (event: PointerEvent) => void;
  /** Escape while dragging, a lost pointer or a lost window. */
  readonly onCancel?: () => void;
  /** The press is over, whichever way. */
  readonly onEnd: () => void;
}

/** Follows one press on the window until it is let go, cancelled or stopped by the function this answers. */
export function followPress(press: ReactPointerEvent<HTMLElement>, handlers: PressHandlers): () => void {
  const { pointerId, clientX: startX, clientY: startY } = press;
  const touch = press.pointerType === "touch";
  const held = touch && handlers.hold;
  const listening = new AbortController();
  const { signal } = listening;
  let armed = !held;
  let moved = false;
  const hold = held
    ? window.setTimeout(() => {
        armed = true;
        handlers.onLift?.();
      }, TOUCH_HOLD_MS)
    : 0;
  const end = (last?: () => void): void => {
    if (signal.aborted) return;
    window.clearTimeout(hold);
    listening.abort();
    try {
      last?.();
    } finally {
      handlers.onEnd();
    }
  };
  const cancel = (): void => end(handlers.onCancel);
  const move = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    const travel = Math.hypot(event.clientX - startX, event.clientY - startY);
    if (!armed) {
      if (travel > TOUCH_SLOP_PX) end();
      return;
    }
    if (!moved && travel < DRAG_THRESHOLD_PX) return;
    moved = true;
    handlers.onMove(event);
  };
  const release = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    end(moved ? () => handlers.onDrop(event) : undefined);
    if (held && armed && !moved) handlers.onHoldRelease?.(event);
  };
  const lost = (event: PointerEvent): void => {
    if (event.pointerId === pointerId) cancel();
  };
  const key = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || !moved) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cancel();
  };
  // Once the press can drag, moving the finger drags instead of scrolling.
  const touchMove = (event: TouchEvent): void => {
    if ((held ? armed : moved) && event.cancelable) event.preventDefault();
  };
  window.addEventListener("pointermove", move, { signal });
  window.addEventListener("pointerup", release, { signal });
  window.addEventListener("pointercancel", lost, { signal });
  window.addEventListener("keydown", key, { capture: true, signal });
  window.addEventListener("blur", cancel, { signal });
  if (touch) window.addEventListener("touchmove", touchMove, { passive: false, signal });
  return () => end();
}

/** Keeps the browser from sending the mouse events of the touch that is ending, whose tap would act on what is there. */
export function cancelNextTap(): void {
  window.addEventListener("touchend", (event) => event.cancelable && event.preventDefault(), {
    once: true,
    passive: false,
    capture: true,
  });
}
