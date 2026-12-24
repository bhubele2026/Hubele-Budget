import { Router, type IRouter, type Request, type Response } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { cardPlanMarksTable, cardPlanRulesTable, db } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth";
import { householdTodayISO } from "../lib/householdClock";
import { getItBack, getItBackRows, selectableYears } from "../lib/getItBack";

// (Get it back) The page's reads and the two writes a member makes: mark a use, take it back. Every route is scoped by
// `req.householdId`. Nothing here calls the bank or a model.

const router: IRouter = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** The asked year (default: this one), or null after answering 400. */
function yearOf(req: Request, res: Response, today: string): number | null {
  const years = selectableYears(today);
  const year = req.query.year === undefined ? Number(today.slice(0, 4)) : Number(req.query.year);
  if (years.includes(year)) return year;
  res.status(400).json({ error: `year must be one of ${years.join(", ")}.` });
  return null;
}

router.get("/cards/get-it-back", requireAuth, async (req, res): Promise<void> => {
  const today = householdTodayISO();
  const year = yearOf(req, res, today);
  if (year === null) return;
  res.json(await getItBack(req.householdId!, year, today));
});

router.get("/cards/get-it-back/rows", requireAuth, async (req, res): Promise<void> => {
  const today = householdTodayISO();
  const year = yearOf(req, res, today);
  if (year === null) return;
  const key = typeof req.query.key === "string" ? req.query.key : "";
  if (!/^(summary|card|credit|earn|renewal):[A-Za-z0-9_:-]{1,150}$/.test(key)) {
    res.status(400).json({ error: "invalid_key" });
    return;
  }
  const rows = await getItBackRows(req.householdId!, key, year, today);
  if (!rows) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json(rows);
});

router.post("/cards/get-it-back/marks", requireAuth, async (req, res): Promise<void> => {
  const householdId = req.householdId!;
  const today = householdTodayISO();
  const { ruleRef, usedOn } = (req.body ?? {}) as { ruleRef?: unknown; usedOn?: unknown };
  if (typeof ruleRef !== "string" || ruleRef === "" || ruleRef.length > 60 || !isDay(usedOn) || usedOn > today || usedOn < `${Number(today.slice(0, 4)) - 1}-01-01`) {
    res.status(400).json({ error: "A mark needs a ruleRef and a usedOn day, from last year up to today." });
    return;
  }
  const [rule] = await db
    .select({ ref: cardPlanRulesTable.ref })
    .from(cardPlanRulesTable)
    .where(and(eq(cardPlanRulesTable.householdId, householdId), eq(cardPlanRulesTable.ref, ruleRef), eq(cardPlanRulesTable.active, true), inArray(cardPlanRulesTable.kind, ["credit", "perk"])));
  if (!rule) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const [mark] = await db.insert(cardPlanMarksTable).values({ householdId, ruleRef, usedOn }).returning({ id: cardPlanMarksTable.id, ruleRef: cardPlanMarksTable.ruleRef, usedOn: cardPlanMarksTable.usedOn });
  res.status(201).json(mark);
});

router.delete("/cards/get-it-back/marks/:id", requireAuth, async (req, res): Promise<void> => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: "invalid_id" });
    return;
  }
  const gone = await db
    .delete(cardPlanMarksTable)
    .where(and(eq(cardPlanMarksTable.householdId, req.householdId!), eq(cardPlanMarksTable.id, id)))
    .returning({ id: cardPlanMarksTable.id });
  if (gone.length === 0) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.status(204).end();
});

export default router;
