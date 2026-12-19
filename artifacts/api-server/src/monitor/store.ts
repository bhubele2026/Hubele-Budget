import { and, eq, inArray, isNull, like, not, notInArray, sql } from "drizzle-orm";
import { db, agentFindingsTable, type AgentFinding } from "@workspace/db";
import { withoutNeverFlagged } from "../watch/brain/neverFlag";
import { SEVERITY_RANK, type Finding, type FindingKind, type FindingSeverity } from "./types";

// (AI-3) The findings ledger's rules, in one place.
//
//   no row            insert                              -> NEW
//   unresolved row    bump last_seen (+ fresh figures)    -> not new
//   resolved row      re-fire only if the severity rose, or it was resolved
//                     more than 7 days ago                -> NEW when it does
//   not seen this run an unresolved finding the detectors no longer produce
//                     is resolved (the thing it noticed has cleared)
//
// The cooldown is what keeps a flapping condition (resolved by the owner, or
// cleared and back) from re-alerting every night.

export const REFIRE_AFTER_MS = 7 * 24 * 3600 * 1000;

export type FindingDecision = "insert" | "bump" | "refire" | "reopen" | "skip";

/** What the upsert did with one finding, for the stage that texts: a new one, a new step, a plain refresh, or a re-open. */
export type FindingEvent = "insert" | "step" | "bump" | "reopen";

export function decideFinding(
  existing: { severity: string; resolvedAt: Date | null; answer?: string | null; autoClosed?: boolean } | undefined,
  finding: Pick<Finding, "severity">,
  nowMs: number,
  opts: { reopenSelfClosed?: boolean } = {},
): FindingDecision {
  if (!existing) return "insert";
  // ⭐ A person's answer ("Expected" or "Dismiss") holds for the life of the key: it never comes back.
  if (existing.answer) return "skip";
  if (!existing.resolvedAt) return "bump";
  // (Watch) A finding the look itself closed, whose cause is back inside 7 days, is the same finding again: re-opened
  // in place, not counted as new. (Past 7 days it is new, below.)
  if (opts.reopenSelfClosed && existing.autoClosed && nowMs - existing.resolvedAt.getTime() <= REFIRE_AFTER_MS) return "reopen";
  const rose = SEVERITY_RANK[finding.severity] > (SEVERITY_RANK[existing.severity as FindingSeverity] ?? 0);
  if (rose || nowMs - existing.resolvedAt.getTime() > REFIRE_AFTER_MS) return "refire";
  return "skip";
}

export interface UpsertResult {
  /** Findings the detectors produced this run. */
  detected: number;
  /** Rows created or re-fired: these get an Activity row. */
  created: AgentFinding[];
  /** Unresolved findings this run closed because their cause cleared. */
  autoResolved: number;
  /** (Watch) Every finding touched, with what happened to it. Re-opened and refreshed ones are here, not in `created`. */
  events: Array<{ finding: AgentFinding; event: FindingEvent }>;
  /** (Watch) New findings held back for the next run by the per-run cap. */
  deferred: number;
}

/** (Watch) Options only the Watch passes; the monitor's own pass uses none. */
export interface UpsertOptions {
  /** Findings created by this run are marked `facts.quiet` (never to be texted): a household's first look. */
  quiet?: boolean;
  /** At most this many NEW findings per run, highest severity first; the rest wait for the next run. */
  maxNew?: number;
  /** Findings this run closes are marked, and may be re-opened within 7 days when their cause returns. */
  watch?: boolean;
}

const stepOf = (payload: unknown): number | null => {
  const facts = (payload as { facts?: { step?: unknown } } | null)?.facts;
  return typeof facts?.step === "number" ? facts.step : null;
};

/** A finding made quiet stays quiet for its life: a refresh carries the mark into the new payload. */
function keepQuiet(old: unknown, next: Record<string, unknown>): Record<string, unknown> {
  const was = (old as { facts?: { quiet?: unknown } } | null | undefined)?.facts?.quiet === true;
  return was ? quietPayload(next) : next;
}

function quietPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const facts = (payload.facts && typeof payload.facts === "object" ? payload.facts : {}) as Record<string, unknown>;
  return { ...payload, facts: { ...facts, quiet: true } };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function upsertFindings(
  tx: Tx,
  householdId: string,
  findings: Finding[],
  ranKinds: ReadonlyArray<FindingKind>,
  now: Date,
  opts: UpsertOptions = {},
): Promise<UpsertResult> {
  const created: AgentFinding[] = [];
  const events: UpsertResult["events"] = [];
  let deferred = 0;
  // (Watch W6) What a member said never to raise again (a store or a category) is not filed; kinds that say money is at
  // risk are never dropped. A finding left out here is also not "seen", so an open one of the same key clears below.
  findings = (await withoutNeverFlagged(tx, householdId, findings)).kept;
  const keys = [...new Set(findings.map((f) => f.dedupeKey))];
  const existingRows = keys.length
    ? await tx
        .select()
        .from(agentFindingsTable)
        .where(and(eq(agentFindingsTable.householdId, householdId), inArray(agentFindingsTable.dedupeKey, keys)))
    : [];
  const existing = new Map(existingRows.map((r) => [r.dedupeKey, r]));

  // (Fix pass 3) The over-lines finding keeps a month HIGH-WATER MARK of its step (`facts.maxStep`), carried through a
  // refresh, a re-open and an answer. A text goes out only when N passes it, never for 1 to 0 to 1 or 5, 6, 5, 6.
  const grewPast = new Set<string>();
  // (Deploy) The one over-lines key (`monthly_line:over:<month>`) replaces one finding per line. While old per-line findings
  // are still open, the first insert of the new one is marked quiet (never texted); the same look closes the old ones, silently.
  const overKeys = findings.filter((f) => f.kind === "monthly_line" && f.dedupeKey.startsWith("monthly_line:over:"));
  const legacyOpen =
    overKeys.length > 0
      ? (await tx
          .select({ id: agentFindingsTable.id })
          .from(agentFindingsTable)
          .where(and(eq(agentFindingsTable.householdId, householdId), eq(agentFindingsTable.kind, "monthly_line"), isNull(agentFindingsTable.resolvedAt), not(like(agentFindingsTable.dedupeKey, "monthly_line:over:%"))))
          .limit(1)).length > 0
      : false;
  const quietFor = (f: Finding): boolean => !!opts.quiet || (legacyOpen && f.kind === "monthly_line");
  const marked = findings.map((f) => {
    if (f.kind !== "monthly_line") return f;
    const step = stepOf(f.payload);
    if (step === null) return f;
    const prior = existing.get(f.dedupeKey)?.payload as { facts?: { step?: unknown; maxStep?: unknown } } | null | undefined;
    const priorMax = Math.max(typeof prior?.facts?.maxStep === "number" ? prior.facts.maxStep : 0, typeof prior?.facts?.step === "number" ? prior.facts.step : 0);
    if (existing.has(f.dedupeKey) ? step > priorMax : true) grewPast.add(f.dedupeKey);
    const facts = ((f.payload as { facts?: Record<string, unknown> }).facts ?? {}) as Record<string, unknown>;
    return { ...f, payload: { ...(f.payload as object), facts: { ...facts, maxStep: Math.max(priorMax, step) } } } as typeof f;
  });
  const decided = marked.map((f) => {
    const row = existing.get(f.dedupeKey);
    const autoClosed = (row?.payload as { autoClosed?: unknown } | null | undefined)?.autoClosed === true;
    let decision = decideFinding(row && { ...row, autoClosed }, f, now.getTime(), { reopenSelfClosed: opts.watch });
    // (Fix pass 3, S9) The one over-lines finding speaks for N lines, and its step is N. A person's answer holds for the
    // finding as it was: when N GROWS the finding is a new one and shows again (the other kinds keep "an answer is for life").
    if (decision === "skip" && row?.answer && f.kind === "monthly_line") {
      if (grewPast.has(f.dedupeKey)) decision = "refire";
    }
    return { f, row, decision };
  });
  // The cap on NEW findings: the highest severity first, the rest wait for the next run.
  if (opts.maxNew !== undefined) {
    const fresh = decided.filter((d) => d.decision === "insert" || d.decision === "refire");
    const keep = new Set(
      [...fresh].sort((a, b) => SEVERITY_RANK[b.f.severity] - SEVERITY_RANK[a.f.severity]).slice(0, opts.maxNew),
    );
    for (const d of fresh) {
      if (!keep.has(d)) {
        d.decision = "skip";
        deferred += 1;
      }
    }
  }

  for (const { f, row, decision } of decided) {
    if (decision === "insert") {
      const [made] = await tx
        .insert(agentFindingsTable)
        .values({
          householdId,
          kind: f.kind,
          dedupeKey: f.dedupeKey,
          severity: f.severity,
          confidence: f.confidence,
          payload: quietFor(f) ? quietPayload(f.payload) : f.payload,
          firstSeen: now,
          lastSeen: now,
        })
        .onConflictDoNothing({ target: [agentFindingsTable.householdId, agentFindingsTable.dedupeKey] })
        .returning();
      if (made) {
        created.push(made);
        events.push({ finding: made, event: "insert" });
      }
    } else if (decision === "bump") {
      const [bumped] = await tx
        .update(agentFindingsTable)
        .set({
          lastSeen: now,
          payload: keepQuiet(row!.payload, f.payload),
          confidence: f.confidence,
          // A severity that rises is kept; one that falls is not shown as an all-clear.
          severity: SEVERITY_RANK[f.severity] > SEVERITY_RANK[row!.severity as FindingSeverity] ? f.severity : row!.severity,
        })
        .where(eq(agentFindingsTable.id, row!.id))
        .returning();
      if (bumped) {
        const before = stepOf(row!.payload);
        const after = stepOf(f.payload);
        const stepped = f.kind === "monthly_line" ? grewPast.has(f.dedupeKey) : before !== null && after !== null && after > before;
        events.push({ finding: bumped, event: stepped ? "step" : "bump" });
      }
    } else if (decision === "reopen") {
      const [again] = await tx
        .update(agentFindingsTable)
        .set({
          severity: SEVERITY_RANK[f.severity] > SEVERITY_RANK[row!.severity as FindingSeverity] ? f.severity : row!.severity,
          confidence: f.confidence,
          payload: keepQuiet(row!.payload, f.payload),
          lastSeen: now,
          resolvedAt: null,
        })
        .where(eq(agentFindingsTable.id, row!.id))
        .returning();
      // The over-lines finding texts a re-open only when N passed its month high-water mark.
      if (again) events.push({ finding: again, event: f.kind === "monthly_line" ? (grewPast.has(f.dedupeKey) ? "step" : "bump") : "reopen" });
    } else if (decision === "refire") {
      const [again] = await tx
        .update(agentFindingsTable)
        .set({
          severity: f.severity,
          confidence: f.confidence,
          payload: quietFor(f) ? quietPayload(f.payload) : f.payload,
          firstSeen: now,
          lastSeen: now,
          resolvedAt: null,
          dismissedAt: null,
          answer: null,
        })
        .where(eq(agentFindingsTable.id, row!.id))
        .returning();
      if (again) {
        created.push(again);
        // The over-lines finding that comes back after a week is texted only when N passed its month high-water mark.
        events.push({ finding: again, event: f.kind === "monthly_line" && !grewPast.has(f.dedupeKey) ? "bump" : "insert" });
      }
    }
  }

  // What the detectors no longer produce has cleared.
  const clearable = and(
    eq(agentFindingsTable.householdId, householdId),
    isNull(agentFindingsTable.resolvedAt),
    inArray(agentFindingsTable.kind, [...ranKinds]),
    keys.length ? notInArray(agentFindingsTable.dedupeKey, keys) : sql`true`,
  );
  const closed = await tx
    .update(agentFindingsTable)
    .set(opts.watch ? { resolvedAt: now, payload: sql`${agentFindingsTable.payload} || '{"autoClosed":true}'::jsonb` } : { resolvedAt: now })
    .where(clearable)
    .returning({ id: agentFindingsTable.id });

  return { detected: findings.length, created, autoResolved: closed.length, events, deferred };
}
