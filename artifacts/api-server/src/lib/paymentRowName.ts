import { eq } from "drizzle-orm";
import { db, debtsTable } from "@workspace/db";
import { loadDebtNamer } from "./debtNames";

// ⭐ A PAYMENT ROW NAMES ITS CARD BY REFERENCE. A payment logged by hand is stored as "Payment — <the debt's saved name>" with
// the debt's id on the row (`debtApply`). The saved text is a copy of whatever the debt was called that day; the card's name now
// is the one `debtDisplayName` gives ("Cedar Hollow Card ••1234"). So a row that carries a debt id is shown as "Payment — <that debt's
// display name>", read through the link, never by replacing words in the stored text. A row with no debt id (or whose debt is
// gone) keeps its text. Display only: nothing is written back.

export const PAYMENT_PREFIX = "Payment — ";
const PAID_OFF = " (PAID OFF)";

/** "Payment — <name>[ (PAID OFF)]" for a stored payment description and the debt's display name; null when it is not one. Pure. */
export function paymentLabelFor(description: string | null | undefined, debtShownName: string | null | undefined): string | null {
  if (!description || !debtShownName || !description.startsWith(PAYMENT_PREFIX)) return null;
  return `${PAYMENT_PREFIX}${debtShownName}${description.endsWith(PAID_OFF) ? PAID_OFF : ""}`;
}

export type PaymentRowNamer = (row: { description: string; debtId?: string | null }) => string | null;

/** Could this row be a payment to a linked card? (A debt id and the payment words.) */
export const isLinkedPaymentRow = (r: { description?: string | null; debtId?: string | null }): boolean => !!r.debtId && !!r.description && r.description.startsWith(PAYMENT_PREFIX);

/**
 * One read of the household's debts and card names; the returned function is pure. When `rows` is given and none of them is a
 * linked payment, nothing is read at all (the common list).
 */
export async function loadPaymentRowNamer(householdId: string, ownerUserId?: string | null, rows?: ReadonlyArray<{ description?: string | null; debtId?: string | null }>): Promise<PaymentRowNamer> {
  if (rows && !rows.some(isLinkedPaymentRow)) return () => null;
  const debts = await db
    .select({ id: debtsTable.id, name: debtsTable.name, type: debtsTable.type, plaidAccountId: debtsTable.plaidAccountId })
    .from(debtsTable)
    .where(eq(debtsTable.householdId, householdId));
  if (debts.length === 0) return () => null;
  const namer = await loadDebtNamer(householdId, ownerUserId);
  const shown = new Map(debts.map((d) => [d.id, namer(d)] as const));
  return (row) => (row.debtId ? paymentLabelFor(row.description, shown.get(row.debtId)) : null);
}
