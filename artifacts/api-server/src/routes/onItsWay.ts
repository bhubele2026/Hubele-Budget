import { Router, type IRouter } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, plaidAccountsTable, transactionsTable } from "@workspace/db";
import { GetOnItsWayQueryParams, SetNotFromCheckingBody, SetNotFromCheckingParams } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { answerOf } from "../lib/clickInRows";
import { computeCashSignalDetailed } from "../lib/cashSignal";
import { POSITION_HORIZON_DAYS } from "../lib/moneyPosition";

/**
 * ⭐ MONEY ON ITS WAY (`lib/onItsWay.ts`, the one function that decides it; read here through the forecast ledger).
 *
 *   GET /forecast/on-its-way                         the held payments, as the rows behind a figure
 *   PUT /forecast/on-its-way/:id/not-from-checking   the owner's "Not from checking" (and its undo)
 *
 * The read goes through the same function the forecast reads, so the chip and the curve cannot disagree. The write sets one
 * flag on one card-payment row; the database's revision triggers move the data revision, so every kept answer rebuilds.
 */
const router: IRouter = Router();

router.get("/forecast/on-its-way", requireAuth, async (req, res): Promise<void> => {
  const q = GetOnItsWayQueryParams.safeParse(req.query ?? {});
  if (!q.success) {
    res.status(400).json({ error: "invalid_query" });
    return;
  }
  // The very holds the forecast carries (one ledger, shared and kept like every other page's).
  const held = (await computeCashSignalDetailed(req.householdId!, req.householdOwnerId!, { horizonDays: POSITION_HORIZON_DAYS })).ledger.onItsWay;
  res.json(
    await answerOf(
      req.householdId!,
      held.rows.map((h) => ({
        txId: h.id,
        date: h.date,
        description: h.description,
        plaidAccountId: h.accountId,
        categoryId: null,
        pending: h.pending,
        // The figure counts it as money leaving checking.
        cents: -h.cents,
      })),
      q.data.limit,
    ),
  );
});

router.put("/forecast/on-its-way/:id/not-from-checking", requireAuth, async (req, res): Promise<void> => {
  const params = SetNotFromCheckingParams.safeParse(req.params);
  const body = SetNotFromCheckingBody.safeParse(req.body ?? {});
  if (!params.success || !body.success || !/^[0-9a-f-]{36}$/i.test(params.data.id)) {
    res.status(400).json({ error: "invalid_body" });
    return;
  }
  const t = transactionsTable;
  // Only a positive row on one of this household's credit-card accounts is a card payment.
  const [row] = await db
    .select({ id: t.id })
    .from(t)
    .innerJoin(plaidAccountsTable, and(eq(plaidAccountsTable.accountId, t.plaidAccountId), eq(plaidAccountsTable.householdId, t.householdId)))
    .where(and(eq(t.id, params.data.id), eq(t.householdId, req.householdId!), sql`lower(coalesce(${plaidAccountsTable.type}, '')) = 'credit'`, sql`${t.amount} > 0`));
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  await db.update(t).set({ notFromChecking: body.data.notFromChecking }).where(and(eq(t.id, row.id), eq(t.householdId, req.householdId!)));
  res.json({ id: row.id, notFromChecking: body.data.notFromChecking });
});

export default router;
