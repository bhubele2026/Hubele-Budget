import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { budgetCategoriesTable, db, debtsTable, householdFactsTable, householdMembersTable, recurringItemsTable, type HouseholdFact } from "@workspace/db";
import { merchantSignature } from "../../lib/merchantNameExtract";
import { MATERIAL_CHANGE, MAX_STATEMENT, MAX_TAUGHT_FACTS, TOPICS, type Fact, type FactView, type Origin, type Topic } from "./types";

// (Watch W6) The facts table's rules, in one place.
//
//   learned   `applyLearned`: a new key is written; a key whose key figure moved MATERIAL_CHANGE (10%) or more, or whose
//             `shape` changed (the sentence changed in kind), is closed (`superseded_at`) and rewritten, so what
//             changed and since when stays on the record; a smaller drift updates the row in place (keeping `hidden`
//             and `pinned`); an identical fact writes nothing. A key the data no longer supports is closed, unless a
//             piece of the data could not be read this time (absence is not evidence).
//   taught    typed by a member and stored exactly as typed (`statement`); never altered, never parsed for meaning.
//             Untrusted text everywhere it is read.
//
// ⭐ No fact text is ever written to a log: this file logs nothing.

export type LearnedData = { keyFigure: number | null; shape: string } & Record<string, unknown>;

const figureOf = (data: unknown): number | null => {
  const v = (data as { keyFigure?: unknown } | null)?.keyFigure;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const shapeOf = (data: unknown): string => String((data as { shape?: unknown } | null)?.shape ?? "");

/** Whether a learned fact moved enough (or changed in kind) to close the old row and write a new one. */
export function isMaterialChange(old: { data: unknown }, next: Pick<Fact, "keyFigure" | "shape">): boolean {
  if (shapeOf(old.data) !== next.shape) return true;
  const a = figureOf(old.data);
  const b = next.keyFigure;
  if (a === null || b === null) return a !== b;
  if (a === 0) return b !== 0;
  return Math.abs(b - a) / Math.abs(a) >= MATERIAL_CHANGE;
}

export interface ApplyResult {
  written: number;
  updated: number;
  superseded: number;
  closed: number;
  unchanged: number;
}

/** Key order is not meaning: jsonb returns keys in its own order, so compare with the keys sorted. */
const canon = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canon(x)])) : v;
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

export async function applyLearned(householdId: string, facts: Fact[], opts: { now?: Date; allowClose?: boolean } = {}): Promise<ApplyResult> {
  const now = opts.now ?? new Date();
  const out: ApplyResult = { written: 0, updated: 0, superseded: 0, closed: 0, unchanged: 0 };
  await db.transaction(async (tx) => {
    const current = await tx
      .select()
      .from(householdFactsTable)
      .where(and(eq(householdFactsTable.householdId, householdId), eq(householdFactsTable.origin, "learned"), isNull(householdFactsTable.supersededAt)));
    const byKey = new Map(current.map((r) => [r.factKey, r]));
    const seen = new Set<string>();
    for (const f of facts) {
      seen.add(f.key);
      const data: LearnedData = { ...f.data, keyFigure: f.keyFigure, shape: f.shape };
      const row = byKey.get(f.key);
      if (!row) {
        await tx.insert(householdFactsTable).values({ householdId, origin: "learned", topic: f.topic, factKey: f.key, statement: f.statement, data, firstLearnedAt: now, updatedAt: now });
        out.written++;
      } else if (isMaterialChange(row, f)) {
        await tx.update(householdFactsTable).set({ supersededAt: now }).where(eq(householdFactsTable.id, row.id));
        await tx.insert(householdFactsTable).values({ householdId, origin: "learned", topic: f.topic, factKey: f.key, statement: f.statement, data, pinned: row.pinned, firstLearnedAt: now, updatedAt: now });
        out.superseded++;
      } else if (row.statement === f.statement && row.topic === f.topic && sameJson(row.data, data)) {
        out.unchanged++;
      } else {
        await tx.update(householdFactsTable).set({ statement: f.statement, topic: f.topic, data, updatedAt: now }).where(eq(householdFactsTable.id, row.id));
        out.updated++;
      }
    }
    if (opts.allowClose !== false) {
      const gone = current.filter((r) => r.factKey && !seen.has(r.factKey)).map((r) => r.id);
      if (gone.length > 0) {
        await tx.update(householdFactsTable).set({ supersededAt: now }).where(inArray(householdFactsTable.id, gone));
        out.closed = gone.length;
      }
    }
  });
  return out;
}

export function toView(row: HouseholdFact, previous: { statement: string; until: string } | null = null): FactView {
  return {
    id: row.id,
    key: row.factKey,
    origin: row.origin as Origin,
    topic: row.topic as Topic,
    statement: row.statement,
    data: (row.data ?? {}) as Record<string, unknown>,
    pinned: row.pinned,
    authorUserId: row.authorUserId,
    since: row.firstLearnedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    previous,
  };
}

/** The household's current facts a member can see: learned ones not marked wrong, taught ones, decisions. */
export async function listCurrent(householdId: string): Promise<FactView[]> {
  const rows = await db
    .select()
    .from(householdFactsTable)
    .where(and(eq(householdFactsTable.householdId, householdId), isNull(householdFactsTable.supersededAt), eq(householdFactsTable.hidden, false)))
    .orderBy(desc(householdFactsTable.firstLearnedAt), householdFactsTable.id);
  const keys = rows.filter((r) => r.origin === "learned" && r.factKey).map((r) => r.factKey as string);
  const previous = new Map<string, { statement: string; until: string }>();
  if (keys.length > 0) {
    const old = await db
      .select({ factKey: householdFactsTable.factKey, statement: householdFactsTable.statement, supersededAt: householdFactsTable.supersededAt })
      .from(householdFactsTable)
      .where(and(eq(householdFactsTable.householdId, householdId), eq(householdFactsTable.origin, "learned"), isNotNull(householdFactsTable.supersededAt), inArray(householdFactsTable.factKey, keys)))
      .orderBy(desc(householdFactsTable.supersededAt))
      .limit(Math.min(2000, keys.length * 6));
    for (const o of old) if (o.factKey && !previous.has(o.factKey) && o.supersededAt) previous.set(o.factKey, { statement: o.statement, until: o.supersededAt.toISOString() });
  }
  return rows.map((r) => toView(r, r.factKey ? (previous.get(r.factKey) ?? null) : null));
}

// ── taught facts and decisions ──────────────────────────────────────────────

export type AboutType = "store" | "category" | "bill" | "debt" | "person";
export interface About {
  type: AboutType;
  key: string;
  label: string;
}
export interface TeachInput {
  statement: string;
  topic?: Topic;
  kind: "taught" | "decision";
  about?: About;
  neverFlag?: boolean;
  /** The inbound text this fact came from (a "remember ..." text): a second call with the same id stores nothing. */
  sourceMessageId?: string;
}

export type TeachError = "empty" | "too_long" | "limit" | "bad_topic" | "bad_about" | "never_flag_needs_subject";

const ABOUT_TOPIC: Record<AboutType, Topic> = { store: "stores", category: "spending", bill: "bills", debt: "debts", person: "people" };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The key a store is kept under: the app's own merchant signature of what was given. */
export function storeKeyOf(raw: string): string {
  return merchantSignature(raw) || raw.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Check a subject link against this household's own rows; return the normalised link or null. */
export async function resolveAbout(householdId: string, about: About): Promise<About | null> {
  const label = about.label.trim().slice(0, 80);
  const key = about.key.trim();
  if (!key || key.length > 120 || !label) return null;
  switch (about.type) {
    case "store": {
      const k = storeKeyOf(key);
      return k ? { type: "store", key: k, label } : null;
    }
    case "category": {
      if (!UUID_RE.test(key)) return null;
      const [r] = await db.select({ id: budgetCategoriesTable.id }).from(budgetCategoriesTable).where(and(eq(budgetCategoriesTable.id, key), eq(budgetCategoriesTable.householdId, householdId)));
      return r ? { type: "category", key, label } : null;
    }
    case "bill": {
      if (!UUID_RE.test(key)) return null;
      const [r] = await db.select({ id: recurringItemsTable.id }).from(recurringItemsTable).where(and(eq(recurringItemsTable.id, key), eq(recurringItemsTable.householdId, householdId)));
      return r ? { type: "bill", key, label } : null;
    }
    case "debt": {
      if (!UUID_RE.test(key)) return null;
      const [r] = await db.select({ id: debtsTable.id }).from(debtsTable).where(and(eq(debtsTable.id, key), eq(debtsTable.householdId, householdId)));
      return r ? { type: "debt", key, label } : null;
    }
    case "person": {
      const [r] = await db.select({ id: householdMembersTable.userId }).from(householdMembersTable).where(and(eq(householdMembersTable.userId, key), eq(householdMembersTable.householdId, householdId)));
      return r ? { type: "person", key, label } : null;
    }
  }
}

export async function countTaught(householdId: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(householdFactsTable)
    .where(and(eq(householdFactsTable.householdId, householdId), inArray(householdFactsTable.origin, ["taught", "decision"]), isNull(householdFactsTable.supersededAt)));
  return r?.n ?? 0;
}

/** Store what a member typed, exactly as typed. */
export async function createTaught(householdId: string, userId: string, input: TeachInput): Promise<{ ok: true; fact: FactView } | { ok: false; error: TeachError }> {
  if (input.statement.trim() === "") return { ok: false, error: "empty" };
  if (input.statement.length > MAX_STATEMENT) return { ok: false, error: "too_long" };
  if (input.topic !== undefined && !(TOPICS as readonly string[]).includes(input.topic)) return { ok: false, error: "bad_topic" };
  let about: About | null = null;
  if (input.about) {
    about = await resolveAbout(householdId, input.about);
    if (!about) return { ok: false, error: "bad_about" };
  }
  if (input.neverFlag && (!about || (about.type !== "store" && about.type !== "category"))) return { ok: false, error: "never_flag_needs_subject" };
  if (input.sourceMessageId) {
    // A job retry of the same inbound text: the fact is already stored, so nothing is stored twice.
    const [prior] = await db
      .select()
      .from(householdFactsTable)
      .where(and(eq(householdFactsTable.householdId, householdId), sql`${householdFactsTable.data}->>'sourceMessage' = ${input.sourceMessageId}`))
      .limit(1);
    if (prior) return { ok: true, fact: toView(prior) };
  }
  if ((await countTaught(householdId)) >= MAX_TAUGHT_FACTS) return { ok: false, error: "limit" };
  const data: Record<string, unknown> = {};
  if (input.sourceMessageId) data.sourceMessage = input.sourceMessageId;
  if (about) data.about = about;
  if (input.neverFlag) data.neverFlag = true;
  const [row] = await db
    .insert(householdFactsTable)
    .values({
      householdId,
      origin: input.kind,
      topic: input.topic ?? (about ? ABOUT_TOPIC[about.type] : "other"),
      statement: input.statement,
      data,
      authorUserId: userId,
      pinned: input.kind === "decision",
    })
    .returning();
  return { ok: true, fact: toView(row!) };
}

export interface PatchInput {
  statement?: string;
  pinned?: boolean;
  topic?: Topic;
  neverFlag?: boolean;
}

export type PatchResult = { ok: true; fact: FactView } | { ok: false; error: TeachError | "not_found" | "learned_statement" };

/** Edit this household's taught fact or decision; a learned fact may only be pinned or unpinned. */
export async function patchFact(householdId: string, id: string, input: PatchInput): Promise<PatchResult> {
  const [row] = await db.select().from(householdFactsTable).where(and(eq(householdFactsTable.id, id), eq(householdFactsTable.householdId, householdId), isNull(householdFactsTable.supersededAt)));
  if (!row) return { ok: false, error: "not_found" };
  const set: Partial<typeof householdFactsTable.$inferInsert> = { updatedAt: new Date() };
  const taught = row.origin !== "learned";
  if (input.statement !== undefined || input.topic !== undefined || input.neverFlag !== undefined) {
    if (!taught) return { ok: false, error: "learned_statement" };
  }
  if (input.statement !== undefined) {
    if (input.statement.trim() === "") return { ok: false, error: "empty" };
    if (input.statement.length > MAX_STATEMENT) return { ok: false, error: "too_long" };
    set.statement = input.statement;
  }
  if (input.topic !== undefined) {
    if (!(TOPICS as readonly string[]).includes(input.topic)) return { ok: false, error: "bad_topic" };
    set.topic = input.topic;
  }
  if (input.neverFlag !== undefined) {
    const data = { ...((row.data ?? {}) as Record<string, unknown>) };
    const about = data.about as About | undefined;
    if (input.neverFlag && (!about || (about.type !== "store" && about.type !== "category"))) return { ok: false, error: "never_flag_needs_subject" };
    if (input.neverFlag) data.neverFlag = true;
    else delete data.neverFlag;
    set.data = data;
  }
  if (input.pinned !== undefined) set.pinned = input.pinned;
  const [updated] = await db.update(householdFactsTable).set(set).where(and(eq(householdFactsTable.id, id), eq(householdFactsTable.householdId, householdId))).returning();
  return { ok: true, fact: toView(updated!) };
}

/** Delete this household's taught fact or decision. A learned fact is never deleted by a member (it can be marked wrong). */
export async function deleteTaught(householdId: string, id: string): Promise<"deleted" | "not_found" | "learned"> {
  const [row] = await db.select({ origin: householdFactsTable.origin }).from(householdFactsTable).where(and(eq(householdFactsTable.id, id), eq(householdFactsTable.householdId, householdId)));
  if (!row) return "not_found";
  if (row.origin === "learned") return "learned";
  await db.delete(householdFactsTable).where(and(eq(householdFactsTable.id, id), eq(householdFactsTable.householdId, householdId)));
  return "deleted";
}

/** A member says a learned fact is wrong: it stays hidden until its figures change materially (a new row). */
export async function markWrong(householdId: string, id: string): Promise<"hidden" | "not_found" | "taught"> {
  const [row] = await db.select({ origin: householdFactsTable.origin }).from(householdFactsTable).where(and(eq(householdFactsTable.id, id), eq(householdFactsTable.householdId, householdId), isNull(householdFactsTable.supersededAt)));
  if (!row) return "not_found";
  if (row.origin !== "learned") return "taught";
  await db.update(householdFactsTable).set({ hidden: true, updatedAt: new Date() }).where(and(eq(householdFactsTable.id, id), eq(householdFactsTable.householdId, householdId)));
  return "hidden";
}
