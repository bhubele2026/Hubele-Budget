import { Router, type IRouter } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { budgetCategoriesTable, db, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth";
import { householdTodayISO } from "../lib/householdClock";
import { cleanMerchant } from "../lib/merchantNameExtract";
import { loadAnnotatedRows } from "../lib/bankLedger";
import { buildCardPlanReport, renderCardPlanText, LINE_ROWS_MAX } from "../monitor/cardPlan/checks";
import { loadCardPlanFacts } from "../monitor/cardPlan/load";
import { mergeUpsert, readRules, validateRules, writeRules, type RulesBody } from "../monitor/cardPlan/rulesIo";
import { loadAccountNamer } from "../lib/debtNames";
import { withBudgetLineNames } from "../lib/budgetLineNames";

// (Watch: card plan) The card plan's reads and writes. Every route is scoped by `req.householdId` (any member of the
// household). Nothing here calls the bank or a model; the report is computed from the household's stored rows and its
// own rules. The only writes are to the two rule tables.

const router: IRouter = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The day's report, live: `force` so a look's once-a-day gate never hides it. */
router.get("/watch/card-plan", requireAuth, async (req, res): Promise<void> => {
  const householdId = req.householdId!;
  const facts = await loadCardPlanFacts(householdId, householdTodayISO(), { force: true });
  if (!facts || facts.rules.length === 0) {
    res.json({ hasRules: false, report: { date: householdTodayISO(), followed: [], broken: [], comingUp: [], cannotSee: [] }, text: "" });
    return;
  }
  const report = buildCardPlanReport(facts);
  res.json({ hasRules: true, report, text: renderCardPlanText(report) });
});

router.get("/watch/card-plan/rules", requireAuth, async (req, res): Promise<void> => {
  res.json(await readRules(req.householdId!));
});

const write = (replace: boolean) =>
  async (req: Parameters<Parameters<IRouter["put"]>[1]>[0], res: Parameters<Parameters<IRouter["put"]>[1]>[1]): Promise<void> => {
    const householdId = req.householdId!;
    // A replace names every account it needs. An upsert may also name accounts already stored, and leaves every stored
    // optional field alone when the body omits it.
    const stored = replace ? undefined : await readRules(householdId);
    const body = stored ? mergeUpsert(req.body, stored) : req.body;
    const problem = validateRules(body, new Set(stored?.accounts.map((a) => a.key)), stored, req.body);
    if (problem) {
      res.status(400).json({ error: problem });
      return;
    }
    const wrote = await writeRules(householdId, body as RulesBody, replace);
    res.json({ ...wrote, ...(await readRules(householdId)) });
  };
/** Replace the household's whole rule set with the body. */
router.put("/watch/card-plan/rules", requireAuth, write(true));
/** Add or update the rows in the body by key / ref; nothing else is touched. */
router.post("/watch/card-plan/rules", requireAuth, write(false));

/** The rows behind a card-plan line, so it can open them (the same answer shape as the week figures'). */
router.get("/watch/card-plan/rows", requireAuth, async (req, res): Promise<void> => {
  const householdId = req.householdId!;
  const raw = typeof req.query.ids === "string" ? req.query.ids : "";
  const ids = [...new Set(raw.split(",").filter(Boolean))];
  if (ids.length === 0 || ids.length > LINE_ROWS_MAX || !ids.every((x) => UUID_RE.test(x))) {
    res.status(400).json({ error: "invalid_query" });
    return;
  }
  const [txns, annotated, accounts, cats] = await Promise.all([
    db.select().from(transactionsTable).where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, ids))),
    loadAnnotatedRows(householdId, ids),
    db
      .select({ accountId: plaidAccountsTable.accountId, name: plaidAccountsTable.name, mask: plaidAccountsTable.mask, institution: plaidItemsTable.institutionName })
      .from(plaidAccountsTable)
      .leftJoin(plaidItemsTable, eq(plaidItemsTable.id, plaidAccountsTable.itemId))
      .where(eq(plaidAccountsTable.householdId, householdId)),
    db.select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, sourceKind: budgetCategoriesTable.sourceKind, debtId: budgetCategoriesTable.debtId }).from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, householdId)),
  ]);
  const accountOf = new Map(accounts.map((a) => [a.accountId, a] as const));
  // A card reads by its current short name (the page adds the mask); a bank account keeps its bank name.
  const nameOf = await loadAccountNamer(householdId);
  // Display only: the rules match the STORED name (monitor/cardPlan/load.ts); this row list shows the debt's one name.
  const catName = new Map((await withBudgetLineNames(householdId, req.householdOwnerId, cats)).map((c) => [c.id, c.name] as const));
  // Spend shows positive, a payment or refund negative: the Watch's other row lists read the same way.
  const rows = txns
    .map((t) => {
      const a = t.plaidAccountId ? accountOf.get(t.plaidAccountId) : undefined;
      const cents = -Math.round(Number(t.amount) * 100);
      const ann = annotated.get(t.id) as { displayName?: unknown } | undefined;
      return {
        id: t.id,
        date: t.occurredOn,
        name: String(ann?.displayName ?? cleanMerchant(t.description) ?? t.description),
        accountName: (a ? nameOf(a.accountId)?.name : undefined) ?? a?.name ?? a?.institution ?? t.account ?? "Manual entry",
        mask: a?.mask ?? null,
        categoryName: t.categoryId ? (catName.get(t.categoryId) ?? null) : null,
        pending: t.pending,
        amount: (cents / 100).toFixed(2),
        cents,
      };
    })
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || a.id.localeCompare(b.id));
  const total = rows.reduce((t, r) => t + r.cents, 0);
  res.json({
    period: { from: rows[rows.length - 1]?.date ?? "", to: rows[0]?.date ?? "" },
    total: (total / 100).toFixed(2),
    liveTotal: (total / 100).toFixed(2),
    count: rows.length,
    capped: false,
    limit: LINE_ROWS_MAX,
    note: null,
    rows: rows.map(({ cents: _c, ...r }) => r),
  });
});

export default router;
