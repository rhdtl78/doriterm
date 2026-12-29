import type { StorageLike } from "../storage/guarded.ts";
import { reloadIntoWaitingWorker, SWAP_MS, type UpdateDeps } from "./reload-into-waiting.ts";

/**
 * How long after the first missing file a page keeps trying for the new version before it shows the crash screen. A
 * file of the new build can answer 404 for up to about 52 s after a deploy, measured on production (#4995).
 */
export const RECOVERY_LIMIT_MS = 90_000;

/** The pauses between reloads after the first immediate one start at 2 s and double to 15 s. */
const RETRY_BASE_MS = 2_000;
const RETRY_CAP_MS = 15_000;

const RECOVERY_KEY = "doriterm.chunk-reload";

// Vite dispatches preloadError for exceptions thrown by the module itself too.
// Only import and stylesheet fetch failures can be repaired by getting the new shell.
const LOAD_FAILURE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|not a valid JavaScript MIME type for module script|Unable to preload CSS/i;

interface Recovery {
  readonly entry: string;
  readonly startedAt: number;
  readonly attempts: number;
}

/** A test hook: e2e sets window.__dorifaceChunkRecoveryMs before the page loads to shorten the wait (#4995). */
function limitMs(): number {
  const value: unknown = Reflect.get(globalThis, "__dorifaceChunkRecoveryMs");
  return typeof value === "number" && value > 0 ? value : RECOVERY_LIMIT_MS;
}

const retryPauseMs = (attempt: number): number => Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.min(attempt, 8));

function readRecovery(storage: StorageLike): Recovery | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(RECOVERY_KEY) ?? "null");
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const entry: unknown = Reflect.get(parsed, "entry");
  const startedAt: unknown = Reflect.get(parsed, "startedAt");
  const attempts: unknown = Reflect.get(parsed, "attempts");
  if (typeof entry !== "string" || typeof startedAt !== "number" || typeof attempts !== "number") return null;
  return { entry, startedAt, attempts };
}

/** Saves the recovery and tells whether the tab's storage kept it: a tab that cannot remember must not reload on. */
function writeRecovery(storage: StorageLike, recovery: Recovery): boolean {
  const value = JSON.stringify(recovery);
  storage.setItem(RECOVERY_KEY, value);
  return storage.getItem(RECOVERY_KEY) === value;
}

// WebKit rejects pending imports between beforeunload and pagehide, while the document is still visible.
// Reloading it then cancels the destination. A page restored from history can recover imports again.
export function trackPageExit(page: EventTarget): () => boolean {
  let departure: Event | undefined;
  page.addEventListener("beforeunload", (event) => {
    departure = event;
  });
  page.addEventListener("pageshow", () => {
    departure = undefined;
  });
  return () => departure !== undefined && !departure.defaultPrevented;
}

export interface ChunkRecoveryDeps {
  readonly storage: StorageLike;
  /** Reloads the page; the app's own also keeps the pairing invite for it. */
  readonly reload: () => void;
  /** Wall clock in ms since the epoch. */
  readonly now?: () => number;
  /** Runs a reload after a pause. */
  readonly after?: (ms: number, run: () => void) => void;
}

export interface ChunkRecovery {
  /** Handles a vite:preloadError for one page load; a page load handles at most one. */
  readonly handle: (event: Event, entry: string, leaving?: boolean) => void;
  /** Whether this page waits for the new version instead of drawing the app. */
  readonly isWaiting: () => boolean;
  /** Tells subscribers when `isWaiting` changes (useSyncExternalStore). */
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * One page load's chunk recovery (#4995). The first missing file of an entry shows the waiting state and reloads the
 * page at once. A file still missing after that reload reloads it again after growing pauses, for about 90 seconds
 * from the first failure; then the failure takes its normal path to the crash screen. The tab's session storage
 * remembers the recovery across reloads, and a tab that cannot remember one never reloads. A record older than ten
 * windows is over, so a later incident of the same entry starts fresh.
 */
export function createChunkRecovery(deps: ChunkRecoveryDeps): ChunkRecovery {
  const now = deps.now ?? Date.now;
  const after = deps.after ?? ((ms: number, run: () => void): void => void setTimeout(run, ms));
  let handled = false;
  let waiting = false;
  const listeners = new Set<() => void>();
  const setWaiting = (next: boolean): void => {
    if (waiting === next) return;
    waiting = next;
    for (const listener of listeners) listener();
  };

  return {
    handle(event, entry, leaving = false) {
      if (leaving || handled) return;
      const error: unknown = Reflect.get(event, "payload");
      if (!(error instanceof Error) || !LOAD_FAILURE.test(error.message)) return;
      handled = true;
      const at = now();
      const recovery = readRecovery(deps.storage);
      const limit = limitMs();
      const elapsed = recovery === null ? 0 : at - recovery.startedAt;
      // A record belongs to one incident: ten windows (15 minutes) after its first failure it is over, even when the
      // next missing file is of the same entry bundle (a deploy days later).
      if (recovery === null || recovery.entry !== entry || elapsed > limit * 10) {
        if (!writeRecovery(deps.storage, { entry, startedAt: at, attempts: 0 })) return;
        event.preventDefault();
        setWaiting(true);
        deps.reload();
        return;
      }
      if (elapsed >= limit) return;
      if (!writeRecovery(deps.storage, { ...recovery, attempts: recovery.attempts + 1 })) return;
      event.preventDefault();
      setWaiting(true);
      after(Math.min(retryPauseMs(recovery.attempts), limit - elapsed), deps.reload);
    },
    isWaiting: () => waiting,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Reloading a controlled tab immediately can serve the same precached shell again. */
export async function reloadAfterChunkFailure(
  deps: Omit<UpdateDeps, "workers"> & { readonly workers: ServiceWorkerContainer },
): Promise<void> {
  if (!deps.workers?.controller) return deps.reload();
  const registration = await deps.workers.getRegistration();
  if (!registration) return deps.reload();
  if (!registration.waiting && !registration.installing) await registration.update();
  const installing = registration.installing;
  if (installing?.state === "installing") {
    await new Promise<void>((resolve) => {
      const stop = (): void => {
        installing.removeEventListener("statechange", stop);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(stop, SWAP_MS);
      installing.addEventListener("statechange", stop);
    });
  }
  if (!registration.waiting) return deps.reload();
  await reloadIntoWaitingWorker(deps);
}
