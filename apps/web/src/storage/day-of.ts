/** The day of an ISO time as people here write it, without the year. */
export const dayOf = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
