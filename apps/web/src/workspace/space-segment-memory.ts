import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";
import type { PhoneRoute } from "../layout/phone-route.ts";

const KEY = "doriterm.phone.space-tabs";

/** The space segments in display order, also the complete set of restorable tabs. */
export const SPACE_TABS = ["terminals", "files", "changes"] as const;
export type SpaceTab = (typeof SPACE_TABS)[number];
const isSpaceTab = (value: unknown): value is SpaceTab => SPACE_TABS.some((tab) => tab === value);

function readAll(storage: StorageLike): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? "{}");
    return typeof parsed === "object" && parsed !== null ? { ...parsed } : {};
  } catch {
    return {};
  }
}

/** The view a space was last left on, on this device; Terminals for a space never seen or a view that is gone. */
export function lastSpaceTab(space: string, storage: StorageLike = guardedLocalStorage()): SpaceTab {
  const stored = readAll(storage)[space];
  return isSpaceTab(stored) ? stored : "terminals";
}

/** Keeps the view picked in a space, so reopening the space lands on it (as a segmented control keeps its choice). */
export function rememberSpaceTab(space: string, tab: SpaceTab, storage: StorageLike = guardedLocalStorage()): void {
  storage.setItem(KEY, JSON.stringify({ ...readAll(storage), [space]: tab }));
}

/** The route of a space's root on one of its views: Files at the space's own folder, Changes, or Terminals. */
export function spaceTabRoute(space: PhoneRoute, tab: SpaceTab): PhoneRoute {
  return tab === "files" ? { ...space, folder: "/" } : tab === "changes" ? { ...space, changes: true } : space;
}
