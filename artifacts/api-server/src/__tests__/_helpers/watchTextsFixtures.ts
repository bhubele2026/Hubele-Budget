import { randomUUID } from "node:crypto";
import { db, householdMembersTable, householdsTable, profilesTable, recapSettingsTable, agentFindingsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { CONSENT_TEXT_VERSION } from "../../recap/messages";
import { createTestHousehold } from "./testHousehold";

// (Watch W2) A household with an owner and a second member, so "the other member" and "the other household" are real.
// Every number is in the fictional +1 555 555 01xx range; every name is made up.

export interface WatchHousehold {
  householdId: string;
  owner: string;
  spouse: string;
}

export async function makeWatchHousehold(label = "w2"): Promise<WatchHousehold> {
  const owner = `${label}-o-${process.pid}-${randomUUID().slice(0, 8)}`;
  const spouse = `${label}-s-${process.pid}-${randomUUID().slice(0, 8)}`;
  const { householdId } = await createTestHousehold(owner);
  await db.insert(householdMembersTable).values({ userId: spouse, householdId, role: "member" }).onConflictDoNothing();
  await db.insert(profilesTable).values([
    { id: owner, displayName: "Alex Example" },
    { id: spouse, displayName: "Sam Example" },
  ]).onConflictDoNothing();
  return { householdId, owner, spouse };
}

export async function dropWatchHouseholds(hs: WatchHousehold[]): Promise<void> {
  if (!hs.length) return;
  await db.delete(profilesTable).where(inArray(profilesTable.id, hs.flatMap((h) => [h.owner, h.spouse])));
  await db.delete(householdMembersTable).where(inArray(householdMembersTable.userId, hs.flatMap((h) => [h.owner, h.spouse])));
  await db.delete(householdsTable).where(inArray(householdsTable.id, hs.map((h) => h.householdId)));
}

/** A verified, not-stopped member on a made-up number. */
export async function verifyMember(householdId: string, userId: string, phone: string, over: Partial<typeof recapSettingsTable.$inferInsert> = {}) {
  await db
    .insert(recapSettingsTable)
    .values({ householdId, userId, phoneE164: phone, verifiedAt: new Date(), consentedAt: new Date(), consentTextVersion: CONSENT_TEXT_VERSION, ...over })
    .onConflictDoUpdate({
      target: [recapSettingsTable.householdId, recapSettingsTable.userId],
      set: { phoneE164: phone, verifiedAt: new Date(), optedOutAt: null, consentTextVersion: CONSENT_TEXT_VERSION, ...over },
    });
}

let n = 0;
/** An open finding with the payload shape the checks store. */
export async function makeFinding(
  householdId: string,
  over: Partial<typeof agentFindingsTable.$inferInsert> & { kind?: string } = {},
) {
  n += 1;
  const [row] = await db
    .insert(agentFindingsTable)
    .values({
      householdId,
      kind: "bank_stale",
      dedupeKey: `t:${randomUUID()}:${n}`,
      severity: "watch",
      confidence: "confirmed",
      payload: { quietHours: 120 },
      ...over,
    })
    .returning();
  return row!;
}

export async function dropFindings(householdId: string) {
  await db.delete(agentFindingsTable).where(eq(agentFindingsTable.householdId, householdId));
}
