import { Router, type IRouter } from "express";
import { requireAuth } from "../middlewares/requireAuth";
import { latestWeekReview, type WeekReviewFacts } from "../lib/watch/weekReview";

// (Watch W7) The last Sunday week review, as the Watch page draws it. Read-only: the review job wrote the row; nothing
// is computed here. Scoped by `req.householdId`. Dollars are whole numbers of cents divided by 100.

const router: IRouter = Router();
const dollars = (cents: number): number => cents / 100;

export function reviewView(f: WeekReviewFacts) {
  return {
    weekStart: f.weekStart,
    weekEnd: f.weekEnd,
    lines: f.lines.map((l) => ({ name: l.name, amount: dollars(l.amountCents), spent: dollars(l.spentCents) })),
    total: f.total ? { spent: dollars(f.total.spentCents), amount: dollars(f.total.amountCents) } : null,
    debtChange: f.debt.changeCents === null ? null : dollars(f.debt.changeCents),
    debtPaid: f.debt.paidCents === null ? null : dollars(f.debt.paidCents),
    wins: f.wins.map((w) =>
      w.kind === "line_under"
        ? { kind: w.kind, names: w.names }
        : w.kind === "streak"
          ? { kind: w.kind, weeks: w.weeks }
          : w.kind === "debt_down"
            ? { kind: w.kind, amount: dollars(w.cents) }
            : { kind: w.kind },
    ),
    plan: f.plan
      ? { kind: f.plan.kind, name: f.plan.name, monthly: dollars(f.plan.monthlyCents), daysSooner: f.plan.daysSooner, monthsSooner: f.plan.monthsSooner ?? null, getsOutOfDebt: f.plan.getsOutOfDebt }
      : null,
  };
}

router.get("/watch/review", requireAuth, async (req, res): Promise<void> => {
  const facts = await latestWeekReview(req.householdId!);
  res.json({ review: facts ? reviewView(facts) : null });
});

export default router;
