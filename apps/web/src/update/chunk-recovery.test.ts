import { describe, expect, test } from "bun:test";
import { guardedStorage, type StorageLike } from "../storage/guarded.ts";
import { createChunkRecovery, RECOVERY_LIMIT_MS, trackPageExit } from "./chunk-recovery.ts";

const stale = (message = "Importing a module script failed.") =>
  Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload: new TypeError(message) });

const ENTRY = "https://app.doriterm.test/assets/index-a.js";

function memoryStorage(): StorageLike & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

interface Page {
  /** Delivers one vite:preloadError to this page load and returns it, so a test can read defaultPrevented. */
  readonly fail: (message?: string, entry?: string, leaving?: boolean) => Event;
  readonly isWaiting: () => boolean;
  readonly waitingChanges: boolean[];
}

interface Tab {
  readonly storage: StorageLike;
  /** The hand clock's time at which each reload was asked for. */
  readonly reloads: number[];
  /** Timers not yet run; the recovery books reloads through them. */
  readonly timers: { readonly due: number; readonly run: () => void }[];
  now: number;
  /** A browser page load: a fresh recovery over this tab's session storage. */
  open(): Page;
  /** Lets the clock reach the earliest pending timer and runs it. */
  runNextTimer(): void;
}

function makeTab(storage: StorageLike = memoryStorage()): Tab {
  const reloads: number[] = [];
  const timers: { readonly due: number; readonly run: () => void }[] = [];
  const world: Tab = {
    storage,
    reloads,
    timers,
    now: 0,
    open() {
      const waitingChanges: boolean[] = [];
      const recovery = createChunkRecovery({
        storage,
        reload: () => void reloads.push(world.now),
        now: () => world.now,
        after: (ms, run) => void timers.push({ due: world.now + ms, run }),
      });
      recovery.subscribe(() => waitingChanges.push(recovery.isWaiting()));
      return {
        fail(message, entry = ENTRY, leaving = false) {
          const event = stale(message);
          recovery.handle(event, entry, leaving);
          return event;
        },
        isWaiting: () => recovery.isWaiting(),
        waitingChanges,
      };
    },
    runNextTimer() {
      const next = timers.reduce<(typeof timers)[number] | undefined>(
        (earliest, timer) => (earliest === undefined || timer.due < earliest.due ? timer : earliest),
        undefined,
      );
      if (next === undefined) throw new Error("no timer is pending");
      timers.splice(timers.indexOf(next), 1);
      world.now = Math.max(world.now, next.due);
      next.run();
    },
  };
  return world;
}

describe("chunk recovery (#4995)", () => {
  test("the first missing file reloads at once, and a concurrent failure on the same page does not add another", () => {
    const world = makeTab();
    const page = world.open();
    const safari = page.fail("'text/html' is not a valid JavaScript MIME type for module script '/assets/old.js'");
    expect(safari.defaultPrevented).toBe(true);
    expect(world.reloads).toEqual([0]);
    expect(world.timers).toEqual([]);
    // While the immediate reload runs, the page says it is loading the new version instead of drawing an error.
    expect(page.isWaiting()).toBe(true);

    // A second import failing before the page leaves is left to the error path; the reload is already under way.
    const concurrent = page.fail("Failed to fetch dynamically imported module: /assets/old.js");
    expect(concurrent.defaultPrevented).toBe(false);
    expect(world.reloads).toEqual([0]);
    expect(world.timers).toEqual([]);
    expect(page.isWaiting()).toBe(true);
  });

  test("still missing after the first reload: it waits and reloads with growing pauses until about 90 seconds, then takes the crash path", () => {
    const world = makeTab();
    world.open().fail();
    // The reload landed on a page whose file is still 404: wait for the first growing pause instead of reloading again.
    let page = world.open();
    const reloaded: number[] = [0];
    let waits = 0;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const failure = page.fail();
      if (!failure.defaultPrevented) break;
      expect(page.isWaiting()).toBe(true);
      expect(page.isWaiting() && page.waitingChanges.at(-1)).toBe(true);
      waits += 1;
      expect(world.timers).toHaveLength(1);
      const due = world.timers[0]?.due ?? 0;
      reloaded.push(due);
      world.runNextTimer();
      expect(world.reloads.at(-1)).toBe(due);
      page = world.open();
    }
    // Growing pauses (2, 4, 8, 15 s, held at 15 s) until the limit; the last pause is clamped to it.
    expect(reloaded).toEqual([0, 2_000, 6_000, 14_000, 29_000, 44_000, 59_000, 74_000, 89_000, 90_000]);
    expect(world.reloads).toEqual(reloaded);
    expect(waits).toBe(reloaded.length - 1);
    // At the limit the failure is no longer prevented, nothing waits, and no timer is booked: the crash screen shows.
    expect(page.isWaiting()).toBe(false);
    expect(world.timers).toEqual([]);
    const last = page.fail();
    expect(last.defaultPrevented).toBe(false);
    expect(world.reloads).toEqual(reloaded);
  });

  test("the 90 seconds count from the first failure, across the reloads", () => {
    const world = makeTab();
    world.open().fail();
    world.now = RECOVERY_LIMIT_MS - 1_000;
    const page = world.open();
    const failure = page.fail();
    expect(failure.defaultPrevented).toBe(true);
    expect(page.isWaiting()).toBe(true);
    // Only the last second is left: the pause is clamped to it.
    expect(world.timers[0]?.due).toBe(RECOVERY_LIMIT_MS);
    world.runNextTimer();
    const crash = world.open().fail();
    expect(crash.defaultPrevented).toBe(false);
  });

  test("several imports failing together share one reload and one retry", () => {
    const world = makeTab();
    const first = world.open();
    first.fail();
    first.fail("Failed to fetch dynamically imported module: /assets/a.js");
    expect(world.reloads).toEqual([0]);
    expect(world.timers).toEqual([]);
    expect(first.isWaiting()).toBe(true);

    // After the reload, two imports fail at once: one wait, one timer, one attempt used.
    const next = world.open();
    const one = next.fail();
    const two = next.fail("Failed to fetch dynamically imported module: /assets/b.js");
    expect(one.defaultPrevented).toBe(true);
    expect(two.defaultPrevented).toBe(false);
    expect(next.isWaiting()).toBe(true);
    expect(world.timers).toHaveLength(1);
    expect(world.timers[0]?.due).toBe(2_000);
    world.runNextTimer();

    // The next page's pause is the second one: the concurrent failure spent no retry.
    const after = world.open();
    after.fail();
    expect(world.timers.map((timer) => timer.due - world.now)).toEqual([4_000]);
  });

  test("a new entry bundle after a deploy gets its own immediate reload", () => {
    const world = makeTab();
    world.open().fail(undefined, ENTRY);
    expect(world.reloads).toEqual([0]);
    const page = world.open();
    const reloaded = page.fail(undefined, "https://app.doriterm.test/assets/index-b.js");
    expect(reloaded.defaultPrevented).toBe(true);
    expect(world.reloads).toEqual([0, 0]);
    expect(world.timers).toEqual([]);
    expect(page.isWaiting()).toBe(true);
  });

  test("a recovered tab meets a missing file of the same entry a day later: immediate reload and a fresh window", () => {
    const world = makeTab();
    world.open().fail();
    // The recovery worked out and the tab kept running on the same entry, until a deploy days later.
    const day = 24 * 60 * 60 * 1000;
    world.now += day;
    const page = world.open();
    const failure = page.fail();
    expect(failure.defaultPrevented).toBe(true);
    expect(page.isWaiting()).toBe(true);
    expect(world.reloads).toEqual([0, day]);
    expect(world.timers).toEqual([]);
    // The new window is fresh: the reload meets the same file again and waits the first pause.
    const again = world.open();
    expect(again.fail().defaultPrevented).toBe(true);
    expect(world.timers[0]?.due).toBe(day + 2_000);
  });

  test("a file that never returns stays on the crash path for the next minutes, without another reload", () => {
    const world = makeTab();
    world.open().fail();
    world.now = RECOVERY_LIMIT_MS;
    const past = world.open();
    expect(past.fail().defaultPrevented).toBe(false);
    expect(world.reloads).toEqual([0]);
    // A hand reload a minute later meets the same failure: still the crash path, no reload and no wait.
    world.now += 60_000;
    const later = world.open();
    expect(later.fail().defaultPrevented).toBe(false);
    expect(later.isWaiting()).toBe(false);
    expect(world.reloads).toEqual([0]);
    expect(world.timers).toEqual([]);
  });

  test("an evaluation error and a tab that cannot store its recovery take the normal error path", () => {
    const evaluation = makeTab().open().fail("Cannot read properties of undefined");
    expect(evaluation.defaultPrevented).toBe(false);

    // A tab whose session storage refuses every write never reloads and never waits: no loop is possible.
    const blockedWorld = makeTab(guardedStorage(undefined));
    const blocked = blockedWorld.open();
    expect(blocked.fail().defaultPrevented).toBe(false);
    expect(blocked.isWaiting()).toBe(false);
    expect(blockedWorld.reloads).toEqual([]);
    expect(blockedWorld.timers).toEqual([]);

    // A tab that stored the first failure but refuses the retry's write does not schedule a retry either.
    const items = new Map<string, string>();
    let writes = 0;
    const once: StorageLike = {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => {
        writes += 1;
        if (writes === 1) items.set(key, value);
      },
      removeItem: (key) => void items.delete(key),
    };
    const onceWorld = makeTab(once);
    onceWorld.open().fail();
    expect(onceWorld.reloads).toEqual([0]);
    const second = onceWorld.open();
    expect(second.fail().defaultPrevented).toBe(false);
    expect(second.isWaiting()).toBe(false);
    expect(onceWorld.timers).toEqual([]);
  });
});

test("a canceled import while navigating away leaves the retry available after a history restore (#4446)", () => {
  const page = new EventTarget();
  const storage = memoryStorage();
  let reloads = 0;
  const leaving = trackPageExit(page);
  const recovery = createChunkRecovery({ storage, reload: () => reloads++ });
  const fail = () => recovery.handle(stale(), "build", leaving());
  page.dispatchEvent(new Event("beforeunload"));
  fail();
  expect(reloads).toBe(0);
  page.dispatchEvent(new Event("pageshow"));
  fail();
  fail();
  expect(reloads).toBe(1);
});

test("a navigation prevented by another listener leaves recovery enabled", () => {
  const page = new EventTarget();
  const leaving = trackPageExit(page);
  page.addEventListener("beforeunload", (event) => event.preventDefault());
  page.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  expect(leaving()).toBe(false);
});
