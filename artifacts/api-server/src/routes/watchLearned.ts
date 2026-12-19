import { Router, type IRouter } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { agentFindingsTable, db, transactionsTable, watchBaselinesTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth";
import { householdTodayISO } from "../lib/householdClock";
import { displayNameOf, loadMerchantAliases } from "../lib/merchantDisplay";
import { BASELINE_KIND } from "../monitor/learn/baselines";
import { loadActiveRules, loadLoweredKinds, removeExpectedRule } from "../monitor/learn/expected";
import { loadRankedFixes } from "../monitor/learn/fixes";

// (Watch W3) What the Watch has learned, and the ranked fix. Everything is scoped by `req.householdId`; another
// household's rule is a 404. Nothing here writes money data: the one write forgets an "expected" rule.

const router: IRouter = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KIND_WORDS: Record<string, string> = {
  big_charge: "A big charge",
  repeat_unplanned: "A repeat charge",
  new_subscription: "A new subscription",
  price_creep: "A price rise",
  renewal_ahead: "A yearly renewal",
  weekly_line: "A weekly line",
  weekly_total: "Everyday spending",
  monthly_line: "A monthly line",
  pace_ahead: "A weekly line's pace",
  line_habit: "A line's habit",
  category_trend: "A category's trend",
  card_creep: "A card balance",
  fees_interest: "Interest or fees",
  duplicate_charge: "A double charge",
};

const dollars = (cents: number): string => {
  const r = Math.round(cents / 100);
  return `${r < 0 ? "-" : ""}$${Math.abs(r).toLocaleString("en-US")}`;
};

router.get("/watch/learned", requireAuth, async (req, res): Promise<void> => {
  const householdId = req.householdId!;
  const [kinds, rules, lowered] = await Promise.all([
    db
      .select({
        kind: watchBaselinesTable.kind,
        n: sql<number>`count(*)::int`,
        newest: sql<string | null>`max(${watchBaselinesTable.computedAt})`,
        weeks: sql<number>`coalesce(max((${watchBaselinesTable.stats} -> 'weekly' ->> 'weeks')::int), 0)::int`,
      })
      .from(watchBaselinesTable)
      .where(eq(watchBaselinesTable.householdId, householdId))
      .groupBy(watchBaselinesTable.kind),
    loadActiveRules(householdId),
    loadLoweredKinds(householdId),
  ]);
  const n = (k: string): number => kinds.find((r) => r.kind === k)?.n ?? 0;
  const newest = kinds.map((k) => k.newest).filter((x): x is string => !!x).sort().pop() ?? null;

  // One plain line per rule: what kind of thing, and the store or line, read now from the household's own rows.
  const from = rules.map((r) => r.createdFromFindingId).filter((x): x is string => !!x);
  const findings = from.length
    ? await db.select().from(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, householdId), inArray(agentFindingsTable.id, from)))
    : [];
  const byFinding = new Map(findings.map((f) => [f.id, f]));
  const txnIds = findings.flatMap((f) => {
    const p = (f.payload ?? {}) as { facts?: { txnIds?: unknown } };
    const ids = p.facts?.txnIds;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string" && UUID_RE.test(x)).slice(0, 1) : [];
  });
  const names = new Map<string, string>();
  if (txnIds.length) {
    const rows = await db
      .select({ id: transactionsTable.id, description: transactionsTable.description })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, txnIds)));
    const aliases = await loadMerchantAliases(householdId);
    for (const t of rows) names.set(t.id, displayNameOf(t.description, aliases).trim().replace(/\s+/g, " ").slice(0, 60));
  }
  const lineOf = (r: (typeof rules)[number]): string => {
    const f = r.createdFromFindingId ? byFinding.get(r.createdFromFindingId) : undefined;
    const p = (f?.payload ?? {}) as { facts?: { txnIds?: string[]; line?: string } };
    const who = (p.facts?.txnIds?.[0] && names.get(p.facts.txnIds[0])) || p.facts?.line || null;
    const what = KIND_WORDS[r.kind] ?? "Something";
    const amount = r.amountCents !== null ? `, about ${dollars(r.amountCents)}` : "";
    return `${what}${who ? `: ${who}` : ""}${amount} is expected.`;
  };

  res.json({
    counts: { merchants: n(BASELINE_KIND.merchant), categories: n(BASELINE_KIND.category), lines: n(BASELINE_KIND.line), repeatMerchants: n(BASELINE_KIND.repeatMerchant), yearly: n(BASELINE_KIND.yearly) },
    computedAt: newest ? new Date(newest).toISOString() : null,
    weeksCovered: Math.max(0, ...kinds.map((k) => k.weeks)),
    expected: rules.map((r) => ({ id: r.id, kind: r.kind, line: lineOf(r), createdAt: r.createdAt.toISOString() })),
    loweredKinds: lowered,
  });
});

router.delete("/watch/learned/expected/:id", requireAuth, async (req, res): Promise<void> => {
  const id = String(req.params.id ?? "");
  if (!UUID_RE.test(id)) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ok = await removeExpectedRule(req.householdId!, id);
  if (!ok) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json({ ok: true });
});

router.get("/watch/fixes", requireAuth, async (req, res): Promise<void> => {
  res.json(await loadRankedFixes(req.householdId!, req.householdOwnerId!, householdTodayISO()));
});

export default router;
