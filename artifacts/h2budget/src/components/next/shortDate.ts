// (WP7) Its own module, re-exported by the `components/next` barrel. The one date form lives in `lib/dates`
// (`shortDate`: "Oct 8"); this keeps the barrel's name and its old pass-through for a string that is not a date.
import { shortDate as shortDateOf } from "@/lib/dates";

/** "2026-10-08" -> "Oct 8" (the string itself when it is not a date). */
export function shortDate(iso: string): string {
  return shortDateOf(iso) || iso;
}
