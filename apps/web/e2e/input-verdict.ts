/** What became of what a person gave a terminal: the parts that arrived, each as often as it did, and what the page said. */
export interface Outcome {
  /** How often each part arrived; a part that did not is absent. */
  readonly arrived: ReadonlyMap<string, number>;
  /** The page's notices about input, in its own words. */
  readonly told: readonly string[];
  /** The terminal took keys again at the end. */
  readonly works: boolean;
}

/** A row in which the new build may say that something was not sent where the published one delivered it, and why. */
export interface Accepted {
  /** The version it is compared with: the entry ends when another one is published. */
  readonly published: string;
  readonly row: string;
  readonly reason: string;
}

/** The first few by their beginning, which is where a block of a paste has its number. */
const few = (parts: readonly string[]): string =>
  parts
    .slice(0, 3)
    .map((part) => part.slice(0, 8))
    .join(", ") + (parts.length > 3 ? ` and ${parts.length - 3} more` : "");

/**
 * Why the new build must not replace the published one in this row; empty when it may (#5251). A refusal that is told is no
 * loss, but one where the published build delivered is a difference a person accepts by name. Nothing accepts a loss without a
 * word, something that arrives twice, or a terminal that takes no keys.
 */
export function faults(
  given: readonly string[],
  published: Outcome,
  next: Outcome,
  accepted: Accepted | undefined,
): string[] {
  const missing = given.filter((part) => !next.arrived.has(part));
  const less = missing.filter((part) => published.arrived.has(part));
  const twice = [...next.arrived].flatMap(([part, times]) => (times > 1 ? [part] : []));
  const told = next.told.length > 0;
  return [
    ...(twice.length > 0 ? [`arrived more than once: ${few(twice)}`] : []),
    ...(missing.length > 0 && !told ? [`lost without a notice: ${few(missing)}`] : []),
    ...(less.length > 0 && told && accepted === undefined
      ? [`told as not sent, where the published build delivers: ${few(less)}`]
      : []),
    ...(next.works ? [] : ["the terminal takes no keys afterwards"]),
  ];
}
