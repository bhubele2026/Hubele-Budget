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

/** One read of the household's debts and card names; the returned function is pure. */
export async function loadPaymentRowNamer(householdId: string, ownerUserId?: string | null): Promise<PaymentRowNamer> {
  const debts = await db
    .select({ id: debtsTable.id, name: debtsTable.name, type: debtsTable.type, plaidAccountId: debtsTable.plaidAccountId })
    .from(debtsTable)
    .where(eq(debtsTable.householdId, householdId));
  if (debts.length === 0) return () => null;
  const namer = await loadDebtNamer(householdId, ownerUserId);
  const shown = new Map(debts.map((d) => [d.id, namer(d)] as const));
  return (row) => (row.debtId ? paymentLabelFor(row.description, shown.get(row.debtId)) : null);
}
