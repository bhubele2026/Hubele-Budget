// ⭐ (Stage 9, category only) THE RETIRED TAGS — Weekly, Monthly, Unplanned,
// Reimbursable (and "reimbursed"), the weekly sub-bucket and who-owes-it.
//
// A charge gets a category and nothing else. The columns stay in the database
// (no column is dropped, no stored row is rewritten) and the API still SENDS
// them as stored until Stage 12, so an older page does not break — but nothing
// writes them any more: a request body that still names one is accepted (so an
// older page's request does not 400) and the field is dropped here, before it
// reaches a write. `worked` (0254) is the one new flag: set with `reviewed`.

export const RETIRED_TAG_FIELDS = [
  "weeklyAllowance",
  "monthlyAllowance",
  "unplannedAllowance",
  "reimbursable",
  "reimbursed",
  "weeklyBucket",
  "owedBy",
] as const;

export type RetiredTagField = (typeof RETIRED_TAG_FIELDS)[number];

/** A copy of a write body without any retired tag field. */
export function withoutRetiredTags<T extends object>(body: T): Omit<T, RetiredTagField> {
  const out: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  for (const k of RETIRED_TAG_FIELDS) delete out[k];
  return out as Omit<T, RetiredTagField>;
}

/**
 * `worked: true` for a write that marks a row reviewed (the same write sets both,
 * so bank sync's "a person worked this row" guard — `reviewed OR worked` — holds
 * the moment a person confirms it). Empty for any other write: `worked` is never
 * cleared.
 */
export function workedWith(write: { reviewed?: boolean | null | undefined }): { worked?: true } {
  return write.reviewed === true ? { worked: true } : {};
}
