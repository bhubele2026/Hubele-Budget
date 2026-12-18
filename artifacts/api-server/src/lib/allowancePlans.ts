// ⭐ (Stage 12) The weekly plan is retired: nothing in the forecast, the budget or the
// payoff reads a plan. This file is only what the old suggestion path (deleted
// with Suggestions) still imports; the table stays, nothing else reads it.

import { asc, eq } from "drizzle-orm";
import { allowancePlansTable, db, type AllowancePlan } from "@workspace/db";

/** An `allowance_plans` row as the API serves it. */
export interface AllowancePlanView {
  id: string;
  memberUserId: string | null;
  period: string;
  amount: string;
  effectiveFrom: string;
  source: string;
  derivation: unknown;
  createdAt: string;
}

export function toAllowancePlanView(r: AllowancePlan): AllowancePlanView {
  return {
    id: r.id,
    memberUserId: r.memberUserId,
    period: r.period,
    amount: r.amount,
    effectiveFrom: r.effectiveFrom,
    source: r.source,
    derivation: r.derivation ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

/** Every plan row of the household, oldest start first. */
export async function loadAllowancePlans(householdId: string): Promise<AllowancePlan[]> {
  return db
    .select()
    .from(allowancePlansTable)
    .where(eq(allowancePlansTable.householdId, householdId))
    .orderBy(
      asc(allowancePlansTable.period),
      asc(allowancePlansTable.effectiveFrom),
      asc(allowancePlansTable.createdAt),
    );
}
