import { Router, type IRouter } from "express";
import { and, eq, isNull, max } from "drizzle-orm";
import { db, householdFactsTable } from "@workspace/db";
import { PatchBrainFactBody, TeachBrainFactBody } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { runLearner } from "../watch/brain";
import { readClerkFirstNameMap } from "../watch/brain/load";
import { orderFacts } from "../watch/brain";
import { createTaught, deleteTaught, listCurrent, markWrong, patchFact, type About } from "../watch/brain/store";
import { TOPICS, type FactView, type Topic } from "../watch/brain/types";

// (Watch W6) The Brain's routes: what H2 knows about the household, and what a member tells it.
// Everything is scoped by `req.householdId`; a fact of another household is a 404, never a 403. Nothing here computes
// a figure: the page shows what the nightly learner stored and what a member typed (kept exactly as typed).
// ⭐ No fact text is logged.

const router: IRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 20 writes a minute per user: a sliding window kept in memory (a restart forgets it, which only ever lets one through). */
export const BRAIN_WRITES_PER_MINUTE = 20;
const writes = new Map<string, number[]>();
export function resetBrainWriteLimit(): void {
  writes.clear();
}
function tooMany(userId: string, now: number = Date.now()): boolean {
  const recent = (writes.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= BRAIN_WRITES_PER_MINUTE) {
    writes.set(userId, recent);
    return true;
  }
  recent.push(now);
  writes.set(userId, recent);
  return false;
}

const ERROR_TEXT: Record<string, string> = {
  empty: "Write something for H2 to remember.",
  too_long: "That is too long: keep it to 240 characters.",
  limit: "H2 already holds 200 things you told it. Delete one first.",
  bad_topic: "That topic is not one H2 keeps.",
  bad_about: "H2 could not find what that is about.",
  never_flag_needs_subject: "Pick a store or a category to stop flagging.",
  learned_statement: "H2 learned this one itself: mark it wrong instead of editing it.",
};

function viewOf(f: FactView, names: Map<string, string>) {
  const about = (f.data.about ?? null) as About | null;
  return {
    id: f.id,
    origin: f.origin,
    topic: f.topic,
    statement: f.statement,
    pinned: f.pinned,
    authorName: f.authorUserId ? (names.get(f.authorUserId) ?? null) : null,
    since: f.since,
    updatedAt: f.updatedAt,
    previous: f.previous,
    about,
    neverFlag: f.data.neverFlag === true,
  };
}

router.get("/watch/brain", requireAuth, async (req, res): Promise<void> => {
  const householdId = req.householdId!;
  const [facts, last] = await Promise.all([
    listCurrent(householdId),
    db
      .select({ at: max(householdFactsTable.updatedAt) })
      .from(householdFactsTable)
      .where(and(eq(householdFactsTable.householdId, householdId), eq(householdFactsTable.origin, "learned"), isNull(householdFactsTable.supersededAt))),
  ]);
  const authors = [...new Set(facts.map((f) => f.authorUserId).filter((x): x is string => !!x))];
  const names = authors.length > 0 ? await readClerkFirstNameMap(authors) : new Map<string, string>();
  const ordered = orderFacts(facts);
  const topics = TOPICS.map((topic) => ({ topic, facts: ordered.filter((f) => f.topic === topic).map((f) => viewOf(f, names)) })).filter((t) => t.facts.length > 0);
  res.json({ topics, total: facts.length, lastLearnedAt: last[0]?.at ? last[0].at.toISOString() : null });
});

router.post("/watch/brain/facts", requireAuth, async (req, res): Promise<void> => {
  const body = TeachBrainFactBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: ERROR_TEXT.too_long });
    return;
  }
  if (tooMany(req.actualUserId ?? req.userId!)) {
    res.status(429).json({ error: "Slow down: H2 takes 20 notes a minute." });
    return;
  }
  const b = body.data;
  const r = await createTaught(req.householdId!, req.actualUserId ?? req.userId!, {
    statement: b.statement,
    topic: b.topic as Topic | undefined,
    kind: b.kind,
    about: b.about as About | undefined,
    neverFlag: b.neverFlag,
  });
  if (!r.ok) {
    res.status(r.error === "limit" ? 409 : 400).json({ error: ERROR_TEXT[r.error] ?? "That did not go through.", code: r.error });
    return;
  }
  const authors = new Map<string, string>(r.fact.authorUserId ? await readClerkFirstNameMap([r.fact.authorUserId]) : []);
  res.status(201).json(viewOf(r.fact, authors));
});

router.patch("/watch/brain/facts/:id", requireAuth, async (req, res): Promise<void> => {
  const id = String(req.params.id ?? "");
  if (!UUID_RE.test(id)) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const body = PatchBrainFactBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: ERROR_TEXT.too_long });
    return;
  }
  if (tooMany(req.actualUserId ?? req.userId!)) {
    res.status(429).json({ error: "Slow down: H2 takes 20 notes a minute." });
    return;
  }
  const r = await patchFact(req.householdId!, id, { ...body.data, topic: body.data.topic as Topic | undefined });
  if (!r.ok) {
    if (r.error === "not_found") {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.status(400).json({ error: ERROR_TEXT[r.error] ?? "That did not go through.", code: r.error });
    return;
  }
  const authors = new Map<string, string>(r.fact.authorUserId ? await readClerkFirstNameMap([r.fact.authorUserId]) : []);
  res.json(viewOf(r.fact, authors));
});

router.delete("/watch/brain/facts/:id", requireAuth, async (req, res): Promise<void> => {
  const id = String(req.params.id ?? "");
  if (!UUID_RE.test(id)) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (tooMany(req.actualUserId ?? req.userId!)) {
    res.status(429).json({ error: "Slow down: H2 takes 20 notes a minute." });
    return;
  }
  const r = await deleteTaught(req.householdId!, id);
  if (r === "not_found") {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (r === "learned") {
    res.status(400).json({ error: "H2 learned this one itself: mark it wrong instead." });
    return;
  }
  res.status(204).end();
});

router.post("/watch/brain/facts/:id/wrong", requireAuth, async (req, res): Promise<void> => {
  const id = String(req.params.id ?? "");
  if (!UUID_RE.test(id)) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (tooMany(req.actualUserId ?? req.userId!)) {
    res.status(429).json({ error: "Slow down: H2 takes 20 notes a minute." });
    return;
  }
  const r = await markWrong(req.householdId!, id);
  if (r === "not_found") {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (r === "taught") {
    res.status(400).json({ error: "Only what H2 learned can be marked wrong. Edit or delete what you told it." });
    return;
  }
  res.status(204).end();
});

router.post("/watch/brain/learn", requireAuth, async (req, res): Promise<void> => {
  if (!req.actualUserId || req.actualUserId !== req.householdOwnerId) {
    res.status(403).json({ error: "Only the household owner asks H2 to learn now" });
    return;
  }
  const r = await runLearner(req.householdId!, req.householdOwnerId!);
  res.json({ derived: r.derived, written: r.written, updated: r.updated, superseded: r.superseded, closed: r.closed, unchanged: r.unchanged });
});

export default router;
