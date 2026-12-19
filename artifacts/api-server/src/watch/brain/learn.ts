import { eq } from "drizzle-orm";
import { db, householdsTable } from "@workspace/db";
import { householdTodayISO } from "../../lib/householdClock";
import { logger } from "../../lib/logger";
import { deriveAll } from "./derive";
import { loadBrainData, type LoadOptions } from "./load";
import { applyLearned, type ApplyResult } from "./store";
import type { BrainData, Fact } from "./types";

// (Watch W6) THE LEARNER: read the household once, derive every fact it can stand behind, and apply them to the facts
// table. Read-only on money: the only table it writes is `household_facts`. No Plaid call, no model call. Idempotent:
// a second run over the same data changes nothing (no row, no `updated_at`).
//
// ⭐ The log line carries counts only: never a fact, a name or a figure.

export interface LearnResult extends ApplyResult {
  derived: number;
  failedPieces: number;
}

export interface LearnOptions extends LoadOptions {
  todayISO?: string;
  now?: Date;
  /** Tests hand in loaded data instead of reading the household. */
  data?: BrainData;
}

export async function runLearner(householdId: string, ownerUserId: string | undefined, opts: LearnOptions = {}): Promise<LearnResult> {
  let owner = ownerUserId;
  if (!owner) {
    const [h] = await db.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
    if (!h) throw new Error("brain: household not found");
    owner = h.owner;
  }
  const today = opts.todayISO ?? householdTodayISO(opts.now);
  const data = opts.data ?? (await loadBrainData(householdId, owner, today, opts));
  const facts: Fact[] = deriveAll(data);
  const derived = facts.length;
  const failedPieces = data.failed.length;
  const applied = await applyLearned(householdId, facts, { now: opts.now, allowClose: data.failed.length === 0 });
  logger.info({ householdId, derived, ...applied, failedPieces }, "brain: learned");
  return { ...applied, derived, failedPieces };
}
