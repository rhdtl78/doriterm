import type { Settle } from "./drag-settle.ts";
import { type ListDragState, rowShiftOf } from "./list-drop-geometry.ts";
import { type DragState, shiftOf } from "./tab-drop-geometry.ts";

const MOTION = "transition-[translate,opacity] duration-(--duration-micro) ease-out motion-reduce:translate-none!";
const LIFTED = "z-10 cursor-grabbing bg-raised shadow-overlay hover:bg-raised";

/** Where a tab or row is drawn while a drag or its settle is under way, and how it gets there. */
function placed<D extends { readonly id: string; readonly offset: number }>(
  id: string,
  index: number,
  drag: D | null,
  settle: Settle | null,
  shift: (drag: D, index: number) => number,
  lifted: string,
) {
  if (settle?.id === id) {
    return settle.running
      ? { offset: 0, className: MOTION }
      : { offset: settle.offset, className: "motion-reduce:translate-none! motion-reduce:opacity-0" };
  }
  if (drag === null) return { offset: 0, className: "" };
  if (drag.id === id) return { offset: drag.offset, className: lifted };
  return { offset: shift(drag, index), className: MOTION };
}

export const rowPlacement = (id: string, index: number, drag: ListDragState | null, settle: Settle | null) =>
  placed(id, index, drag, settle, rowShiftOf, LIFTED);

export const placement = (id: string, index: number, drag: DragState | null, settle: Settle | null) =>
  placed(id, index, drag, settle, shiftOf, `${LIFTED} border-border`);
