import { expect, test } from "bun:test";
import type { PageSight } from "./poll-while-visible.ts";
import { SessionResumer } from "./session-resume.ts";
import { settle } from "./session-resume.test-support.ts";

function next<T>(into: PromiseWithResolvers<T>[]): Promise<T> {
  const held = Promise.withResolvers<T>();
  into.push(held);
  return held.promise;
}

/** A detached session whose dials and resumes end when the test says so, in the order they were asked. */
function heldSession() {
  const dials: PromiseWithResolvers<unknown>[] = [];
  const resumes: PromiseWithResolvers<void>[] = [];
  const abandoned: Error[] = [];
  const secure = {
    closed: false,
    detached: true,
    resume: () => next(resumes),
    abandon: (error: Error) => abandoned.push(error),
  };
  const session = { secure, redial: () => next(dials) } as unknown as ConstructorParameters<typeof SessionResumer>[0];
  return { session, dials, resumes, abandoned };
}

function link() {
  const closed: true[] = [];
  return { closed, close: () => closed.push(true) };
}

test("a resume that the host answers after the connection was closed carries nothing on", async () => {
  const { session, dials, resumes } = heldSession();
  const carried: true[] = [];
  const resumer = new SessionResumer(session, { resuming: () => undefined, carried: () => carried.push(true) });
  resumer.start(new Error("dropped"));
  dials[0]?.resolve(link());
  await settle();
  expect(resumes.length).toBe(1);
  resumer.stop();
  resumes[0]?.resolve();
  await settle();
  expect(carried).toEqual([]);
});

test("a dial that a wake replaced is closed when it opens after all, and the next one is used", async () => {
  const { session, dials, resumes } = heldSession();
  const resumer = new SessionResumer(session, { resuming: () => undefined });
  resumer.start(new Error("dropped"));
  await settle();
  resumer.now();
  const late = link();
  dials[0]?.resolve(late);
  await settle();
  expect(late.closed).toEqual([true]);
  expect([dials.length, resumes.length]).toEqual([2, 0]);
  resumer.stop();
});

test("asked to go on now, a hidden page dials once instead of waiting to be seen", async () => {
  const { session, dials } = heldSession();
  const resumer = new SessionResumer(session, { resuming: () => undefined, hidden: () => true });
  resumer.start(new Error("dropped"));
  await settle();
  expect(dials.length).toBe(0);
  resumer.now();
  await settle();
  expect(dials.length).toBe(1);
  resumer.stop();
});

test("a page that is seen again has its whole budget again", async () => {
  const listeners = new Set<() => void>();
  const page: PageSight & { visibilityState: DocumentVisibilityState } = {
    visibilityState: "visible",
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
  };
  const turn = (state: DocumentVisibilityState): void => {
    page.visibilityState = state;
    for (const listener of listeners) listener();
  };
  const { session, dials, abandoned } = heldSession();
  let now = 0;
  const win = { addEventListener: () => undefined, removeEventListener: () => undefined };
  const resumer = new SessionResumer(
    session,
    { resuming: () => undefined, now: () => now, sight: { page, win } },
    1_000,
  );
  resumer.start(new Error("dropped"));
  dials[0]?.reject(new Error("refused"));
  await settle();
  turn("hidden");
  now = 5_000;
  turn("visible");
  await settle();
  dials[1]?.reject(new Error("refused"));
  await settle();
  expect(dials.length).toBe(2);
  expect(abandoned).toEqual([]);
  resumer.stop();
});
