/** "<1m", "6m", "2h", "3d" since a moment. */
export function formatAge(sinceMs: number, nowMs: number): string {
  const minutes = Math.floor((nowMs - sinceMs) / 60_000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/** "2h ago", "3 days ago", or "just now" under a minute (mockup 04). */
export function ago(sinceMs: number, nowMs: number): string {
  const age = formatAge(sinceMs, nowMs);
  if (age === "<1m") return "just now";
  if (!age.endsWith("d")) return `${age} ago`;
  const days = Number(age.slice(0, -1));
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
