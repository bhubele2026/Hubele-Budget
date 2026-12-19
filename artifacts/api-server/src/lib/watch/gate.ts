import { eq } from "drizzle-orm";
import { db, householdsTable } from "@workspace/db";
import { resolveOwnerUserId } from "../../middlewares/requireAuth";

// (Watch) Texting costs money and reaches real phones. When the app's owner is configured (OWNER_EMAIL), only the
// owner's household may start a verification or send any text; every other household is refused. When it is not
// configured (tests, a local run) nothing changes. If the owner cannot be resolved right now, the answer is "no":
// a text that waits is better than a text to the wrong household.

export const TEXTS_UNAVAILABLE = "Texts are not available for this household.";

export function ownerGateOn(): boolean {
  return !!process.env.OWNER_EMAIL?.trim();
}

export async function textsAvailable(householdId: string): Promise<boolean> {
  if (!ownerGateOn()) return true;
  const ownerUserId = await resolveOwnerUserId();
  if (!ownerUserId) return false;
  const [h] = await db.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
  return h?.owner === ownerUserId;
}
