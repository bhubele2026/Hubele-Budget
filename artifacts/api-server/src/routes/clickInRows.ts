import { Router, type IRouter, type Response } from "express";
import {
  GetAmexNeedsYouRowsQueryParams,
  GetBankingFlowRowsQueryParams,
  GetBankingPlannedRowsQueryParams,
  GetBudgetMonthRowsParams,
  GetBudgetLayerLinesQueryParams,
  GetBudgetMonthRowsQueryParams,
  GetBudgetPictureDayRowsQueryParams,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { buildBudgetMonthRows } from "../lib/budgetMonthRows";
import { buildDayRows } from "../lib/budgetDayRows";
import { buildLayerLines } from "../lib/budgetLayerLines";
import { buildFlowRows, buildPlannedRows } from "../lib/bankingRows";
import { answerOf } from "../lib/clickInRows";
import { listNeedsYouCardRows } from "../lib/needsYou";
import { LedgerRequestError, hasNul, isCalendarDay } from "../lib/bankLedger";

/**
 * ⭐ CLICK INTO EVERYTHING, STAGE 2: the rows behind a figure on the Budget, Banking and Cards pages. Each answer is
 * `{ total, count, capped, limit, rows }` (the stage-1 contract): `total` and `count` for ALL the rows, `rows` the largest
 * `limit`. Nothing is classified here: each handler calls the owning page's own function (see the lib named in each),
 * so a figure and its rows cannot disagree; parity is tested to the cent (clickInRows.integration.test.ts). Read only; no
 * Plaid call; nothing is written.
 */
const router: IRouter = Router();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CATEGORY_IDS = 100;

function refuse(res: Response, err: unknown): boolean {
  if (err instanceof LedgerRequestError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return true;
  }
  return false;
}

const hasNulIn = (query: Record<string, unknown>): boolean =>
  Object.values(query).some((v) => (Array.isArray(v) ? v : [v]).some((x) => typeof x === "string" && hasNul(x)));

router.get("/budget/months/:monthStart/rows", requireAuth, async (req, res): Promise<void> => {
  const params = GetBudgetMonthRowsParams.safeParse(req.params);
  const q = GetBudgetMonthRowsQueryParams.safeParse(req.query ?? {});
  if (!params.success || !q.success || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(params.data.monthStart)) {
    res.status(400).json({ error: "invalid_query" });
    return;
  }
  const ids = (q.data.categoryIds ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (ids.length > MAX_CATEGORY_IDS || ids.some((id) => !UUID.test(id)) || (!q.data.scope && ids.length === 0)) {
    res.status(400).json({ error: "invalid_query" });
    return;
  }
  const scope = q.data.scope === "expenses" ? ({ kind: "expenses" } as const) : q.data.scope === "income" ? ({ kind: "income" } as const) : ({ kind: "categories", categoryIds: ids } as const);
  res.json(await buildBudgetMonthRows(req.householdId!, params.data.monthStart, scope, q.data.limit, q.data.cardPaid === "1", req.householdOwnerId!));
});

router.get("/budget/picture/day-rows", requireAuth, async (req, res): Promise<void> => {
  const q = GetBudgetPictureDayRowsQueryParams.safeParse(req.query ?? {});
  if (!q.success || !isCalendarDay(q.data.date)) {
    res.status(400).json({ error: "invalid_query" });
    return;
  }
  res.json(
    await buildDayRows(
      { householdId: req.householdId!, householdOwnerId: req.householdOwnerId!, userId: req.userId! },
      `${q.data.month}-01`,
      q.data.date,
      q.data.limit,
    ),
  );
});

router.get("/budget/picture/layer-lines", requireAuth, async (req, res): Promise<void> => {
  const q = GetBudgetLayerLinesQueryParams.safeParse(req.query ?? {});
  if (!q.success) {
    res.status(400).json({ error: "invalid_query" });
    return;
  }
  res.json(
    await buildLayerLines(
      { householdId: req.householdId!, householdOwnerId: req.householdOwnerId!, userId: req.userId! },
      `${q.data.month}-01`,
      q.data.layer,
    ),
  );
});

router.get("/banking/flow-rows", requireAuth, async (req, res): Promise<void> => {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const q = GetBankingFlowRowsQueryParams.safeParse(query);
  if (hasNulIn(query) || !q.success) {
    res.status(400).json({ error: "invalid_query", code: "invalid_query" });
    return;
  }
  try {
    const { account, from, to, dir, limit } = q.data;
    res.json(await buildFlowRows(req.householdId!, req.householdOwnerId!, { account: account === "" ? undefined : account, from, to, dir, limit }));
  } catch (err) {
    if (!refuse(res, err)) throw err;
  }
});

router.get("/banking/planned-rows", requireAuth, async (req, res): Promise<void> => {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const q = GetBankingPlannedRowsQueryParams.safeParse(query);
  if (hasNulIn(query) || !q.success) {
    res.status(400).json({ error: "invalid_query", code: "invalid_query" });
    return;
  }
  try {
    const { account, to, bucket } = q.data;
    res.json(await buildPlannedRows(req.householdId!, req.householdOwnerId!, { account: account === "" ? undefined : account, to, bucket }));
  } catch (err) {
    if (!refuse(res, err)) throw err;
  }
});

router.get("/amex/needs-you-rows", requireAuth, async (req, res): Promise<void> => {
  const q = GetAmexNeedsYouRowsQueryParams.safeParse(req.query ?? {});
  if (!q.success) {
    res.status(400).json({ error: "invalid_query" });
    return;
  }
  const items = await listNeedsYouCardRows(req.householdId!, req.householdOwnerId!);
  res.json(
    await answerOf(
      req.householdId!,
      items.map((r) => ({ txId: r.id, date: r.date, description: r.description, plaidAccountId: r.plaidAccountId, categoryId: r.categoryId, pending: r.pending, cents: r.cents })),
      q.data.limit,
      req.householdOwnerId!,
    ),
  );
});

export default router;
