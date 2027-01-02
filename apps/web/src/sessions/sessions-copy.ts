import { formatAge } from "@doriface/ui";

export function restartedAgo(sinceMs: number, nowMs: number): string {
  const age = formatAge(sinceMs, nowMs);
  return age === "<1m" ? "just now" : `${age} ago`;
}
