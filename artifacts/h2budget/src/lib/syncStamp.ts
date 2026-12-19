import { format, isToday } from "date-fns";

/**
 * "9:06 AM" for a sync today, "Dec 15" for an older day. The one format of the top bar's stamp (`Synced …`) and of
 * the Watch page's "Bank data from …", so a bank time is never printed two ways. Its own module, so the landing
 * chunk does not pick up date-fns through `lib/dates`.
 */
export const syncStampTime = (d: Date): string => (isToday(d) ? format(d, "h:mm a") : format(d, "MMM d"));
