import { createContext, useContext, useEffect } from "react";
import { StoredValue, useValue } from "../storage/value-store.ts";
import { ScreenAwake, type ScreenWakeLock } from "./wake-lock.ts";

const KEY = "doriface.device.keep-awake";

/** The browser's Screen Wake Lock, or null where it has none (an older Safari, Firefox before 126). */
export function screenWakeLock(scope: object = globalThis.navigator): ScreenWakeLock | null {
  const lock: unknown = Reflect.get(scope, "wakeLock");
  return typeof lock === "object" && lock !== null && typeof Reflect.get(lock, "request") === "function"
    ? {
        request: (type) => Reflect.apply(Reflect.get(lock, "request"), lock, [type]),
      }
    : null;
}

/** Off unless stored as on; storage that refuses the read leaves it off, so the app still starts. */
export const keepAwakeStore = new StoredValue(KEY, (stored) => stored === "true");

export const useKeepAwake = (): boolean => useValue(keepAwakeStore);

const lock = screenWakeLock();
const awake = lock === null ? null : new ScreenAwake(lock, document);
let screens = 0;
let holds = 0;
const sync = (): void => void awake?.want(holds > 0 || (keepAwakeStore.value && screens > 0));
keepAwakeStore.subscribe(sync);

/**
 * Whether the terminals in this subtree are on screen. Settings keeps the workspace mounted but hidden, so a terminal
 * there is still mounted while nothing of it shows: it must not hold the screen awake, and it takes the lock back when
 * the workspace shows again.
 */
export const TerminalsOnScreen = createContext(true);

/** Keeps the screen awake whatever the setting says, for a wait that a locked screen would end; returns the release. */
export function holdScreenAwake(): () => void {
  holds += 1;
  sync();
  return () => {
    holds -= 1;
    sync();
  };
}

/** Marks a terminal as on screen while it is mounted in a shown workspace, so the screen stays awake. */
export function useScreenAwake(): void {
  const onScreen = useContext(TerminalsOnScreen);
  useEffect(() => {
    if (!onScreen) return;
    screens += 1;
    sync();
    return () => {
      screens -= 1;
      sync();
    };
  }, [onScreen]);
}
