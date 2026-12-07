import type { Competition } from "@/lib/demo";

export type ExploreTab = "trending" | "new" | "past";

type Dated = Competition & { createdAt?: string; endsAt?: string; startedAt?: string };
const time = (value?: string) => (value ? Date.parse(value) || 0 : 0);

/** A round is over once it is marked ended or its end time has passed. */
export const isPast = (c: Competition, now = Date.now()) => c.status === "ended" || (time((c as Dated).endsAt) > 0 && time((c as Dated).endsAt) <= now);

/**
 * Splits the catalogue for the Explore tabs.
 * Trending: live rounds, the fullest and busiest first.
 * New: everything still running, newest launch first.
 * Past: finished rounds, most recently ended first.
 */
export function exploreGroups(list: Competition[], now = Date.now()): Record<ExploreTab, Competition[]> {
  const running = list.filter(c => !isPast(c, now));
  const fill = (c: Competition) => (c.capacity ? c.joined / c.capacity : 0);
  return {
    trending: running.filter(c => c.status === "open" || c.status === "active").sort((a, b) => fill(b) - fill(a) || b.joined - a.joined),
    new: [...running].sort((a, b) => time((b as Dated).createdAt) - time((a as Dated).createdAt)),
    past: list.filter(c => isPast(c, now)).sort((a, b) => time((b as Dated).endsAt) - time((a as Dated).endsAt)),
  };
}
