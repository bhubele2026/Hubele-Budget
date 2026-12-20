import { useCallback, useMemo } from "react";
import { useNeedsYou } from "@/pages/banking/needsYouApi";

/**
 * ⭐ THE ONE "NEEDS YOU" TEST. Returns `(txId) => boolean`: is this charge one the top bar's count counts?
 *
 * The answer is the server's own set (`GET /banking/needs-you` → `ids`, the very ids `count` is the length of), read
 * under the same key as Reconcile's list, so there is no second request. Every orange "Pick a category" outline (Register,
 * Cards, a card's register) and every chip draws from it: a counted row shows it, a row that is not counted is never
 * orange. While the set is unknown (loading, failed) nothing is marked: never a guess from a row's own fields.
 */
export function useNeedsYouMark(): (txId: string) => boolean {
  const { data } = useNeedsYou();
  const set = useMemo(() => new Set(data?.ids ?? []), [data]);
  return useCallback((txId: string) => set.has(txId), [set]);
}
