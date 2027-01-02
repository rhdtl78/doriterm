/** What a test waits for, one step after the other. */
export interface NamedSteps {
  /** Waits for `promise`; once the time is used up it fails with `name` instead, before the test's own limit does. */
  step<T>(name: string, promise: Promise<T>): Promise<T>;
  /** Gives what follows `ms` from now: a clean-up has its own time, also when the steps before it used theirs. */
  allow(ms: number): void;
}

/**
 * All steps together have `ms`, less than the limit of the test: a wait that is too long then says which one it is, how
 * long the steps before it took, and what `context` knows. Bun's own time-out says none of that.
 */
export function namedSteps(ms: number, context: () => string): NamedSteps {
  let end = performance.now() + ms;
  const taken: string[] = [];
  return {
    allow: (more) => {
      end = performance.now() + more;
    },
    async step(name, promise) {
      const start = performance.now();
      const took = (): number => Math.round(performance.now() - start);
      const late = Promise.withResolvers<never>();
      const timer = setTimeout(
        () =>
          late.reject(
            new Error(
              `still waiting after ${took()} ms for ${name}; before it: ${taken.join(", ") || "nothing"}\n${context()}`,
            ),
          ),
        Math.max(0, end - start),
      );
      try {
        return await Promise.race([promise, late.promise]);
      } finally {
        clearTimeout(timer);
        taken.push(`${name} ${took()} ms`);
      }
    },
  };
}
