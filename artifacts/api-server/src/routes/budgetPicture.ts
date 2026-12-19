import { Router, type IRouter } from "express";
import { requireAuth } from "../middlewares/requireAuth";
import { householdTodayISO } from "../lib/householdClock";
import { buildBudgetPicture } from "../lib/budgetPicture";

const router: IRouter = Router();

/**
 * ⭐ GET /budget/picture?month=YYYY-MM: everything the Budget page's "Picture" card draws (funnel, river, boxes,
 * calendar), assembled from the same functions the pages use. Read-only; no Plaid call. Omitted month = the
 * household's current month.
 */
router.get("/budget/picture", requireAuth, async (req, res): Promise<void> => {
  const raw = typeof req.query.month === "string" ? req.query.month : householdTodayISO().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    res.status(400).json({ error: "month must be YYYY-MM" });
    return;
  }
  res.json(
    await buildBudgetPicture(
      { householdId: req.householdId!, householdOwnerId: req.householdOwnerId!, userId: req.userId! },
      `${raw}-01`,
    ),
  );
});

export default router;
