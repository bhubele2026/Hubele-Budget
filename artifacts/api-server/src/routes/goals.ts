import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import {
  AdjustGoalBody,
  AdjustGoalParams,
  CreateGoalBody,
  DeleteGoalParams,
  ListGoalMovesParams,
  ListGoalMovesQueryParams,
  ListGoalSpendCandidatesParams,
  SpendFromGoalBody,
  SpendFromGoalParams,
  UndoGoalMoveParams,
  UpdateGoalBody,
  UpdateGoalParams,
} from "@workspace/api-zod";
import { db, forecastSettingsTable, goalMovesTable, goalsTable, plaidAccountsTable, recurringItemsTable, type Goal } from "@workspace/db";
import { addDaysISO, goalReserveCents } from "@workspace/avalanche-core";
import { requireAuth } from "../middlewares/requireAuth";
import { goalMathRow, goalViews, listGoals } from "../lib/goals";
import {
  adjustGoal,
  listGoalMoves,
  listSpendCandidates,
  moveView,
  SavingsInputError,
  spendFromGoal,
  undoGoalMove,
} from "../lib/savingsMoves";
import { householdTodayISO } from "../lib/householdClock";

// ⭐ (PR-C) GOALS — savings, buffer, sinking and debt-payoff goals, with the
// money a goal holds back in checking. Household-scoped: any member reads and
// edits the household's goals; nothing here computes a figure (lib/goals.ts →
// avalanche-core). No model ever writes a goal.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const router: IRouter = Router();

class GoalInputError extends Error {}

/** A calendar date maps to itself; "2026-02-30" does not. */
function checkDate(d: string | null | undefined): void {
  if (d && addDaysISO(d, 0) !== d) throw new GoalInputError("targetDate is not a calendar date");
}

function checkPriority(p: number | undefined): void {
  if (p !== undefined && !Number.isInteger(p)) throw new GoalInputError("priority is a whole number");
}

/**
 * The account that backs a goal: one of THIS household's accounts, a deposit
 * account, and never checking — progress is read from savings, never from the
 * checking balance the position already counts.
 */
async function checkBackingAccount(householdId: string, ownerUserId: string, id: string | null | undefined) {
  if (!id) return;
  if (!UUID_RE.test(id)) throw new GoalInputError("plaidAccountId names no account of this household");
  const [[acct], [settings]] = await Promise.all([
    db
      .select({ id: plaidAccountsTable.id, type: plaidAccountsTable.type, subtype: plaidAccountsTable.subtype })
      .from(plaidAccountsTable)
      .where(and(eq(plaidAccountsTable.id, id), eq(plaidAccountsTable.householdId, householdId))),
    db
      .select({ bankSnapshotAccountId: forecastSettingsTable.bankSnapshotAccountId })
      .from(forecastSettingsTable)
      .where(eq(forecastSettingsTable.userId, ownerUserId)),
  ]);
  if (!acct) throw new GoalInputError("plaidAccountId names no account of this household");
  if (acct.type !== "depository" || acct.subtype === "checking" || acct.id === settings?.bankSnapshotAccountId) {
    throw new GoalInputError("a goal is backed by a savings account, never by checking");
  }
}

/** (SAVINGS) The paycheck a goal follows: one of THIS household's income items; fed goals need a start date and a hold. */
async function checkPaycheck(
  householdId: string,
  merged: { paycheckItemId: string | null; perPaycheckAmount: string; perPaycheckFrom: string | null; reservedInChecking: boolean },
) {
  const amt = Number(merged.perPaycheckAmount) || 0;
  if (merged.paycheckItemId) {
    if (!UUID_RE.test(merged.paycheckItemId)) throw new GoalInputError("paycheckItemId names no income of this household");
    const [it] = await db
      .select({ kind: recurringItemsTable.kind })
      .from(recurringItemsTable)
      .where(and(eq(recurringItemsTable.id, merged.paycheckItemId), eq(recurringItemsTable.householdId, householdId)));
    if (!it || it.kind !== "income") throw new GoalInputError("paycheckItemId names no income of this household");
  }
  if (amt > 0) {
    if (!merged.paycheckItemId) throw new GoalInputError("a per-paycheck amount needs the paycheck it follows");
    if (!merged.perPaycheckFrom) throw new GoalInputError("a per-paycheck amount needs the first paycheck date it applies to");
    if (!merged.reservedInChecking) throw new GoalInputError("a goal fed by a paycheck holds its money in checking");
  }
  checkDate(merged.perPaycheckFrom);
}

function savingsError(res: import("express").Response, e: unknown): boolean {
  if (e instanceof SavingsInputError) {
    res.status(e.status).json({ error: e.message });
    return true;
  }
  return false;
}

async function findGoal(householdId: string, id: string): Promise<Goal | null> {
  if (!UUID_RE.test(id)) return null;
  const [g] = await db
    .select()
    .from(goalsTable)
    .where(and(eq(goalsTable.id, id), eq(goalsTable.householdId, householdId)));
  return g ?? null;
}

/** (PR-C) The household's goals with progress, the reserve and the buffer beside them. Read-only. */
router.get("/goals", requireAuth, async (req, res): Promise<void> => {
  const includeArchived = req.query.include === "archived";
  res.json(await listGoals(req.householdId!, req.householdOwnerId!, { includeArchived }));
});

/** (PR-C) Add a goal. */
router.post("/goals", requireAuth, async (req, res): Promise<void> => {
  const parsed = CreateGoalBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const b = parsed.data;
  try {
    checkDate(b.targetDate);
    checkPriority(b.priority);
    await checkBackingAccount(req.householdId!, req.householdOwnerId!, b.plaidAccountId);
    await checkPaycheck(req.householdId!, {
      paycheckItemId: b.paycheckItemId ?? null,
      perPaycheckAmount: b.perPaycheckAmount ?? "0",
      perPaycheckFrom: b.perPaycheckFrom ?? null,
      reservedInChecking: b.reservedInChecking ?? false,
    });
  } catch (e) {
    if (e instanceof GoalInputError) {
      res.status(400).json({ error: e.message });
      return;
    }
    throw e;
  }
  const [g] = await db.transaction(async (tx) => {
    const [row] = await tx
    .insert(goalsTable)
    .values({
      householdId: req.householdId!,
      name: b.name.trim(),
      kind: b.kind,
      targetAmount: b.targetAmount ?? null,
      manualCurrentAmount: b.manualCurrentAmount ?? "0",
      plaidAccountId: b.plaidAccountId ?? null,
      monthlyContribution: b.monthlyContribution ?? "0",
      targetDate: b.targetDate ?? null,
      reservedInChecking: b.reservedInChecking ?? false,
      paycheckItemId: b.paycheckItemId ?? null,
      perPaycheckAmount: b.perPaycheckAmount ?? "0",
      perPaycheckFrom: b.perPaycheckFrom ?? null,
      priority: b.priority ?? 0,
      createdBy: req.actualUserId ?? null,
    })
    .returning();
    // (SAVINGS) The held balance only moves with a goal_moves row: a starting amount is one too.
    if (row && Number(row.manualCurrentAmount) !== 0) {
      await tx.insert(goalMovesTable).values({
        householdId: req.householdId!,
        goalId: row.id,
        kind: "adjust",
        amount: row.manualCurrentAmount,
        movedOn: householdTodayISO(),
        reason: "Starting amount",
        createdBy: req.actualUserId ?? null,
      });
    }
    return [row];
  });
  const [view] = await goalViews(req.householdId!, req.householdOwnerId!, [g!]);
  res.status(201).json(view);
});

/** (PR-C) Edit a goal. */
router.patch("/goals/:id", requireAuth, async (req, res): Promise<void> => {
  const params = UpdateGoalParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = UpdateGoalBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const existing = await findGoal(req.householdId!, params.data.id);
  if (!existing) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const b = parsed.data;
  try {
    checkDate(b.targetDate);
    checkPriority(b.priority);
    if (b.plaidAccountId !== undefined) await checkBackingAccount(req.householdId!, req.householdOwnerId!, b.plaidAccountId);
    await checkPaycheck(req.householdId!, {
      paycheckItemId: b.paycheckItemId !== undefined ? b.paycheckItemId : existing.paycheckItemId,
      perPaycheckAmount: b.perPaycheckAmount ?? existing.perPaycheckAmount,
      perPaycheckFrom: b.perPaycheckFrom !== undefined ? b.perPaycheckFrom : existing.perPaycheckFrom,
      reservedInChecking: b.reservedInChecking ?? existing.reservedInChecking,
    });
    if (b.manualCurrentAmount !== undefined && existing.paycheckItemId && Number(b.manualCurrentAmount) !== Number(existing.manualCurrentAmount)) {
      throw new GoalInputError("a goal fed by a paycheck changes its held balance through a correction (adjust), not an edit");
    }
  } catch (e) {
    if (e instanceof GoalInputError) {
      res.status(400).json({ error: e.message });
      return;
    }
    throw e;
  }
  const set: Partial<typeof goalsTable.$inferInsert> = { updatedAt: new Date() };
  if (b.name !== undefined) set.name = b.name.trim();
  if (b.kind !== undefined) set.kind = b.kind;
  if (b.status !== undefined) set.status = b.status;
  if (b.targetAmount !== undefined) set.targetAmount = b.targetAmount;
  // (SAVINGS) The held balance never moves without its goal_moves row (below, same transaction).
  if (b.plaidAccountId !== undefined) set.plaidAccountId = b.plaidAccountId;
  if (b.monthlyContribution !== undefined) set.monthlyContribution = b.monthlyContribution;
  if (b.targetDate !== undefined) set.targetDate = b.targetDate;
  if (b.reservedInChecking !== undefined) set.reservedInChecking = b.reservedInChecking;
  if (b.paycheckItemId !== undefined) set.paycheckItemId = b.paycheckItemId;
  if (b.perPaycheckAmount !== undefined) set.perPaycheckAmount = b.perPaycheckAmount;
  if (b.perPaycheckFrom !== undefined) set.perPaycheckFrom = b.perPaycheckFrom;
  if (b.priority !== undefined) set.priority = b.priority;
  const [g] = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(goalsTable)
      .set(set)
      .where(and(eq(goalsTable.id, existing.id), eq(goalsTable.householdId, req.householdId!)))
      .returning();
    if (row && b.manualCurrentAmount !== undefined) {
      const delta = Math.round(Number(b.manualCurrentAmount) * 100) - Math.round(Number(row.manualCurrentAmount) * 100);
      if (delta !== 0) {
        await tx
          .update(goalsTable)
          .set({ manualCurrentAmount: b.manualCurrentAmount })
          .where(eq(goalsTable.id, row.id));
        row.manualCurrentAmount = b.manualCurrentAmount;
        await tx.insert(goalMovesTable).values({
          householdId: req.householdId!,
          goalId: row.id,
          kind: "adjust",
          amount: (delta / 100).toFixed(2),
          movedOn: householdTodayISO(),
          reason: "Edited",
          createdBy: req.actualUserId ?? null,
        });
      }
    }
    return [row];
  });
  const [view] = await goalViews(req.householdId!, req.householdOwnerId!, [g!]);
  res.json(view);
});

/**
 * (PR-C) Remove a goal. A goal that has a reserve (money it holds back in
 * checking) is ARCHIVED, not deleted — the record of that money stays, and the
 * reserve is released because only active goals hold one.
 */
router.delete("/goals/:id", requireAuth, async (req, res): Promise<void> => {
  const params = DeleteGoalParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const existing = await findGoal(req.householdId!, params.data.id);
  if (!existing) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const hasReserve = goalReserveCents({ ...goalMathRow(existing), status: "active" }) > 0;
  if (hasReserve) {
    await db
      .update(goalsTable)
      .set({ status: "archived", updatedAt: new Date() })
      .where(and(eq(goalsTable.id, existing.id), eq(goalsTable.householdId, req.householdId!)));
    res.json({ id: existing.id, outcome: "archived" });
    return;
  }
  await db.delete(goalsTable).where(and(eq(goalsTable.id, existing.id), eq(goalsTable.householdId, req.householdId!)));
  res.json({ id: existing.id, outcome: "deleted" });
});

const goalView = async (req: import("express").Request, id: string) => {
  const g = await findGoal(req.householdId!, id);
  const [view] = await goalViews(req.householdId!, req.householdOwnerId!, [g!]);
  return view!;
};

/** (SAVINGS) The goal's held-balance history, newest first, bounded. */
router.get("/goals/:id/moves", requireAuth, async (req, res): Promise<void> => {
  const params = ListGoalMovesParams.safeParse(req.params);
  const q = ListGoalMovesQueryParams.safeParse(req.query);
  if (!params.success || !q.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }
  if (!(await findGoal(req.householdId!, params.data.id))) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json(await listGoalMoves(req.householdId!, params.data.id, q.data.limit));
});

/** (SAVINGS) Recent checking charges the goal could pay: SQL-filtered, at most 50. */
router.get("/goals/:id/spend-candidates", requireAuth, async (req, res): Promise<void> => {
  const params = ListGoalSpendCandidatesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const g = await findGoal(req.householdId!, params.data.id);
  if (!g) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json({
    candidates: await listSpendCandidates(req.householdId!, req.householdOwnerId!, g.id),
    held: g.manualCurrentAmount,
  });
});

/** (SAVINGS) Pay a charge that already left checking from the held money. */
router.post("/goals/:id/spend", requireAuth, async (req, res): Promise<void> => {
  const params = SpendFromGoalParams.safeParse(req.params);
  const body = SpendFromGoalBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }
  if (!UUID_RE.test(body.data.txnId) || !(await findGoal(req.householdId!, params.data.id))) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  try {
    const r = await spendFromGoal({
      householdId: req.householdId!,
      ownerUserId: req.householdOwnerId!,
      goalId: params.data.id,
      txnId: body.data.txnId,
      amount: body.data.amount ?? null,
      actor: req.actualUserId ?? null,
    });
    res.json({ move: moveView(r.move), goal: await goalView(req, r.goalId) });
  } catch (e) {
    if (!savingsError(res, e)) throw e;
  }
});

/** (SAVINGS) A signed correction of the held balance, with a reason. */
router.post("/goals/:id/adjust", requireAuth, async (req, res): Promise<void> => {
  const params = AdjustGoalParams.safeParse(req.params);
  const body = AdjustGoalBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }
  if (!(await findGoal(req.householdId!, params.data.id))) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  try {
    const r = await adjustGoal({
      householdId: req.householdId!,
      goalId: params.data.id,
      amount: body.data.amount,
      reason: body.data.reason,
      actor: req.actualUserId ?? null,
    });
    res.json({ move: moveView(r.move), goal: await goalView(req, r.goalId) });
  } catch (e) {
    if (!savingsError(res, e)) throw e;
  }
});

/** (SAVINGS) Undo one move. */
router.post("/goals/:id/moves/:moveId/undo", requireAuth, async (req, res): Promise<void> => {
  const params = UndoGoalMoveParams.safeParse(req.params);
  if (!params.success || !UUID_RE.test(params.data.moveId)) {
    res.status(params.success ? 404 : 400).json({ error: params.success ? "Not found" : "Invalid request" });
    return;
  }
  if (!(await findGoal(req.householdId!, params.data.id))) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  try {
    const r = await undoGoalMove({
      householdId: req.householdId!,
      goalId: params.data.id,
      moveId: params.data.moveId,
      actor: req.actualUserId ?? null,
    });
    res.json({ move: moveView(r.move), goal: await goalView(req, r.goalId) });
  } catch (e) {
    if (!savingsError(res, e)) throw e;
  }
});

export default router;
