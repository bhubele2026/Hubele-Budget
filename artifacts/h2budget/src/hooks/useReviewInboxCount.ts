import { useSpine } from "@/hooks/useSpine";

/**
 * Count of unmatched current-month bank txns for the Review badge.
 *
 * ⚠️ THIS NOW READS THE SPINE, NOT ITS OWN ENDPOINT. It used to call
 * `GET /forecast/review-count` under a hand-picked `["/api/forecast",
 * "review-count"]` key so that forecast invalidations would sweep it. That was
 * a good trick for one badge, but it meant the number on the landing hero and
 * the number in the nav ribbon were two independent fetches of the same claim —
 * two caches, two moments, and a real chance of showing "3" in one place and
 * "2" in the other. They are the same fact, so they are now one read.
 *
 * The server-side count is unchanged (`lib/reviewCount.ts`, called by both
 * `/forecast/review-count` and `/spine`, with a parity test asserting they
 * match); this hook just stopped asking for it twice. Dropping the separate
 * request is also what lets `/home` open on exactly ONE API call.
 *
 * ⚠️ `null` MEANS UNKNOWN, NOT ZERO. While the spine is loading, or after it
 * failed, there is no count. Callers hide the badge and never claim "All
 * reconciled" on a null.
 */
export function useReviewInboxCount(): number | null {
  const { data } = useSpine();
  return data ? data.reviewCount : null;
}

/** The inbox split: card rows (Cards, a card's register) and the rest (Register). Null while unknown, never 0. */
export function useReviewInboxSplit(): { card: number; other: number } | null {
  const { data } = useSpine();
  return data ? { card: data.reviewCountCard, other: data.reviewCountOther } : null;
}
