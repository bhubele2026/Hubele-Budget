import { logger, scrubbedErr } from "../logger";
import { householdDayOf } from "../householdClock";
import { phoneRef } from "../sms/phone";
import { sendSms } from "../sms/send";
import { inQuietHours } from "./clock";
import { ensureHouseholdTextSettings, isTextable } from "./settings";
import { toVolume } from "./words";
import { reviewText } from "./reviewWords";
import { lastFullWeek, loadWeekReviewFacts, ownerOf, persistWeekReview } from "./weekReview";

// (Watch W7) THE SUNDAY RUN, one household. Sunday 6:00 PM on the household clock the job reviews the week that just
// ended (the last FULL Sunday-to-Saturday week), stores the review once, and texts each member who may be texted
// AND has volume "All" (not "Morning only") AND is outside their quiet hours.
//
// Idempotent: the review row is unique per household per week, and each text carries the key
// `review:<member>:<week start>`, so a retry or a second run changes nothing and no member is ever texted twice for
// one week. A member held back by quiet hours is not texted later: the review is on the Watch page.
// Every text leaves through `sendSms` (kind "review"). Nothing here calls a bank (Plaid) or a model.

export interface WeekReviewRunResult {
  weekStart: string;
  created: boolean;
  sent: number;
  skipped: number;
}

export async function runWeekReview(householdId: string, now: Date = new Date()): Promise<WeekReviewRunResult | null> {
  const owner = await ownerOf(householdId);
  if (!owner) return null;
  const today = householdDayOf(now);
  const { weekStart } = lastFullWeek(today);
  const loaded = await loadWeekReviewFacts(householdId, owner, weekStart, today);
  const { facts, created } = await persistWeekReview(householdId, loaded);
  const result: WeekReviewRunResult = { weekStart, created, sent: 0, skipped: 0 };

  const members = await ensureHouseholdTextSettings(householdId);
  for (const m of members) {
    // Verified and not stopped, with alerts or the morning text on (a member who turned both off wants no text at all),
    // volume All, and outside their quiet hours.
    if (!isTextable(m) || !(m.alertsOn || m.morningOn) || toVolume(m.volume) !== "all" || inQuietHours(now, m.quietStart, m.quietEnd)) {
      result.skipped += 1;
      continue;
    }
    try {
      const sent = await sendSms(
        {
          householdId,
          userId: m.userId,
          kind: "review",
          to: m.phoneE164!,
          body: reviewText(facts, m),
          idempotencyKey: `review:${m.userId}:${weekStart}`,
          forDate: today,
        },
        now,
      );
      if (sent.outcome === "sent") result.sent += 1;
      else result.skipped += 1;
    } catch (err) {
      // One member's trouble never stops the next member's text.
      logger.error({ err: scrubbedErr(err), userRef: phoneRef(m.phoneE164 ?? m.userId) }, "watch week review text failed for a member");
    }
  }
  return result;
}
