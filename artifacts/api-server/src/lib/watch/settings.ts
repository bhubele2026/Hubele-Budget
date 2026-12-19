import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, householdMembersTable, recapSettingsTable, type RecapSettings } from "@workspace/db";

// (Watch W2) One text-settings row per member per household (`recap_settings`, made in 0100, widened in 0258).

export async function ensureTextSettings(householdId: string, userId: string): Promise<RecapSettings> {
  await db.insert(recapSettingsTable).values({ householdId, userId }).onConflictDoNothing();
  const [row] = await db
    .select()
    .from(recapSettingsTable)
    .where(and(eq(recapSettingsTable.householdId, householdId), eq(recapSettingsTable.userId, userId)));
  return row!;
}

/** Every member has a row (the defaults), so the morning read exists for the whole household. */
export async function ensureHouseholdTextSettings(householdId: string): Promise<RecapSettings[]> {
  const members = await db
    .select({ userId: householdMembersTable.userId })
    .from(householdMembersTable)
    .where(eq(householdMembersTable.householdId, householdId));
  if (members.length) {
    await db
      .insert(recapSettingsTable)
      .values(members.map((m) => ({ householdId, userId: m.userId })))
      .onConflictDoNothing();
  }
  if (!members.length) return [];
  return db
    .select()
    .from(recapSettingsTable)
    .where(
      and(
        eq(recapSettingsTable.householdId, householdId),
        inArray(recapSettingsTable.userId, members.map((m) => m.userId)),
      ),
    );
}

/** A member who may be texted: typed and confirmed their own number, and has not stopped. */
export function isTextable(s: Pick<RecapSettings, "phoneE164" | "verifiedAt" | "optedOutAt">): boolean {
  return s.phoneE164 !== null && s.verifiedAt !== null && s.optedOutAt === null;
}

/** The household's members who may be texted right now (and are still members). */
export async function textableMembers(householdId: string): Promise<RecapSettings[]> {
  const rows = await db
    .select({ s: recapSettingsTable })
    .from(recapSettingsTable)
    .innerJoin(
      householdMembersTable,
      and(
        eq(householdMembersTable.userId, recapSettingsTable.userId),
        eq(householdMembersTable.householdId, recapSettingsTable.householdId),
      ),
    )
    .where(
      and(
        eq(recapSettingsTable.householdId, householdId),
        isNotNull(recapSettingsTable.verifiedAt),
        isNotNull(recapSettingsTable.phoneE164),
        isNull(recapSettingsTable.optedOutAt),
      ),
    );
  return rows.map((r) => r.s);
}
