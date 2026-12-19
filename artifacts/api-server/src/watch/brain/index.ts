import { and, eq, isNull } from "drizzle-orm";
import { db, householdFactsTable } from "@workspace/db";
import { createTaught, listCurrent, type TeachError } from "./store";
import type { FactView, Topic } from "./types";
import { TOPICS } from "./types";

// (Watch W6) WHAT THE OTHER STAGES PLUG INTO. Four pure server functions; none calls a model, a bank or writes money
// data. Every function is scoped by `householdId`: another household's facts are never returned.
//
//   brainContext(householdId, { maxLines })      the most useful current facts, as short lines plus their data
//   neverFlagKeys(householdId)                   the stores and categories members said never to raise (neverFlag.ts)
//   recallFacts(householdId, { topic, query })   a read-only lookup shaped as a tool result
//   teachFact(householdId, userId, text)         store a fact a member sent by text ("remember ...")
//
// ⭐ A taught fact or a decision is WHAT A MEMBER TYPED. It is flagged `memberWritten` and its `line` says so: a reader
// must treat it as untrusted text (a model gets it only through `untrusted()` in ai/redact.ts).

export { neverFlagKeys, PROTECTED_KINDS, withoutNeverFlagged, type NeverFlagKeys } from "./neverFlag";
export { runLearner, type LearnResult } from "./learn";

export interface ContextLine {
  id: string;
  origin: FactView["origin"];
  topic: Topic;
  /** One short line ready to read. A member's own words are in quotes and say so. */
  line: string;
  /** The fact's own sentence (a member's words for a taught fact). */
  statement: string;
  memberWritten: boolean;
  pinned: boolean;
  since: string;
  data: Record<string, unknown>;
}

const TOPIC_RANK: Record<Topic, number> = { rules: 0, debts: 1, income: 2, bills: 3, spending: 4, savings: 5, goals: 6, habits: 7, stores: 8, people: 9, other: 10 };

export const MEMBER_MARK = "A member wrote";

function contextLineOf(f: FactView): ContextLine {
  const memberWritten = f.origin !== "learned";
  return {
    id: f.id,
    origin: f.origin,
    topic: f.topic,
    line: memberWritten ? `${MEMBER_MARK}${f.origin === "decision" ? " (a decision)" : ""}: "${f.statement.replace(/\s+/g, " ")}"` : f.statement,
    statement: f.statement,
    memberWritten,
    pinned: f.pinned,
    since: f.since,
    data: f.data,
  };
}

/** Decisions first, then pinned facts, then the rest by topic importance, then oldest first (stable). */
export function orderFacts(facts: FactView[]): FactView[] {
  const rank = (f: FactView): number => (f.origin === "decision" ? 0 : f.pinned ? 1 : f.origin === "taught" ? 2 : 3);
  return [...facts].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      TOPIC_RANK[a.topic] - TOPIC_RANK[b.topic] ||
      learnedRank(a) - learnedRank(b) ||
      a.since.localeCompare(b.since) ||
      a.id.localeCompare(b.id),
  );
}

/** Within a topic, learned facts read in the order the derivations are written (the summary before its parts). */
const KEY_ORDER = ["people.members", "income.monthly", "income.item", "bills.summary", "bills.heaviest", "subs.planned", "subs.repeats", "weekly.total", "weekly.line", "trend.months", "cards.top", "habits.weekday", "habits.weekend", "habits.charges", "stores.top", "debts.summary", "debts.target", "debts.debt", "debts.horizon", "debts.month", "cash.cushion", "cash.low", "savings.held", "savings.rate"];
function learnedRank(f: FactView): number {
  if (f.origin !== "learned") return 0;
  const key = f.key ?? "";
  const i = KEY_ORDER.findIndex((k) => key === k || key.startsWith(`${k}:`));
  return i === -1 ? KEY_ORDER.length : i;
}

export async function brainContext(householdId: string, opts: { maxLines?: number } = {}): Promise<{ lines: ContextLine[]; total: number }> {
  const max = Math.max(1, Math.min(60, Math.floor(opts.maxLines ?? 20)));
  const all = orderFacts(await listCurrent(householdId));
  return { lines: all.slice(0, max).map(contextLineOf), total: all.length };
}

/** Every money amount (integer cents) in a fact's data: a number under a key `cents` or ending in `Cents`. */
export function figuresOf(factId: string, data: unknown): Array<{ factId: string; name: string; cents: number }> {
  const out: Array<{ factId: string; name: string; cents: number }> = [];
  const walk = (v: unknown, path: string, key: string): void => {
    if (typeof v === "number") {
      if (Number.isInteger(v) && (key === "cents" || key.endsWith("Cents"))) out.push({ factId, name: path, cents: v });
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${path}[${i}]`, key));
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) walk(x, path === "" ? k : `${path}.${k}`, k);
    }
  };
  walk(data, "", "");
  return out;
}

export interface RecallResult {
  ok: true;
  facts: Array<{ id: string; topic: Topic; origin: FactView["origin"]; statement: string; memberWritten: boolean; since: string; wasStatement: string | null }>;
  /** EVERY money amount in these facts, in integer cents: a reader quotes these and never computes its own. */
  figures: Array<{ factId: string; name: string; cents: number }>;
  display: string;
}

const STOP = new Set(["the", "a", "an", "of", "and", "or", "to", "is", "are", "what", "how", "much", "do", "we", "our", "my", "for", "in", "on", "does", "did", "about"]);

/** A read-only lookup, shaped as a tool result for the question answering. */
export async function recallFacts(householdId: string, opts: { topic?: string; query?: string } = {}): Promise<RecallResult> {
  const topic = opts.topic && (TOPICS as readonly string[]).includes(opts.topic) ? (opts.topic as Topic) : null;
  let facts = orderFacts(await listCurrent(householdId));
  if (topic) facts = facts.filter((f) => f.topic === topic);
  const words = (opts.query ?? "")
    .toLowerCase()
    .split(/[^a-z0-9$%]+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
  if (words.length > 0) {
    const scored = facts
      .map((f) => ({ f, hits: words.filter((w) => f.statement.toLowerCase().includes(w) || f.topic.includes(w)).length }))
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits);
    facts = scored.map((x) => x.f);
  }
  facts = facts.slice(0, 12);
  const figures = facts.flatMap((f) => (f.origin === "learned" ? figuresOf(f.id, f.data) : []));
  const lines = facts.map(contextLineOf);
  return {
    ok: true,
    facts: facts.map((f, i) => ({ id: f.id, topic: f.topic, origin: f.origin, statement: f.statement, memberWritten: lines[i]!.memberWritten, since: f.since, wasStatement: f.previous?.statement ?? null })),
    figures,
    display: lines.length === 0 ? "H2 knows nothing about that yet." : lines.map((l) => l.line).join("\n"),
  };
}

const REMEMBER_RE = /^\s*remember(?:\s+that)?\s*[:,\-]?\s*/i;

/** A fact a member sent by text. The words after a leading "remember" are stored as typed. */
export async function teachFact(householdId: string, userId: string, text: string, sourceMessageId?: string): Promise<{ ok: true; id: string; statement: string } | { ok: false; error: TeachError }> {
  const statement = text.replace(REMEMBER_RE, "").trim();
  const r = await createTaught(householdId, userId, { statement, kind: "taught", ...(sourceMessageId ? { sourceMessageId } : {}) });
  return r.ok ? { ok: true, id: r.fact.id, statement: r.fact.statement } : { ok: false, error: r.error };
}

/** Count of this household's current learned facts (used by the page's empty state). */
export async function learnedCount(householdId: string): Promise<number> {
  const rows = await db
    .select({ id: householdFactsTable.id })
    .from(householdFactsTable)
    .where(and(eq(householdFactsTable.householdId, householdId), eq(householdFactsTable.origin, "learned"), isNull(householdFactsTable.supersededAt)))
    .limit(1);
  return rows.length;
}
