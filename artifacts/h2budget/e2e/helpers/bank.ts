import "./requireLocal";
import { expect, type Page } from "@playwright/test";
import { db, forecastSettingsTable, plaidAccountsTable, plaidItemsTable } from "@workspace/db";
import { provisionTestHousehold } from "./clerk";

/**
 * The rebuilt Register (`/transactions`) opens only on a linked bank: with no linked account it shows a lone dash. So a
 * spec that wants the Chase ledger first gives its test user a Chase item with one checking account (made-up ids, no
 * access to anything) and makes that account the bank balance's account, like the households the app is built for.
 * Rows the spec then adds through the API (no account) list on that account's ledger, as manual rows do.
 */
export async function provisionChaseBank(
  userId: string,
  opts: { mask?: string } = {},
): Promise<{ householdId: string; plaidAccountId: string; accountRowId: string }> {
  const householdId = await provisionTestHousehold(userId);
  const suffix = Math.random().toString(36).slice(2, 8);
  const [item] = await db
    .insert(plaidItemsTable)
    .values({
      userId,
      householdId,
      itemId: `e2e-item-${suffix}`,
      accessToken: "e2e-no-access",
      institutionName: "Chase",
      institutionSlug: "chase",
    })
    .returning();
  const [acct] = await db
    .insert(plaidAccountsTable)
    .values({
      userId,
      householdId,
      itemId: item!.id,
      accountId: `e2e-acct-${suffix}`,
      name: "Total Checking",
      mask: opts.mask ?? "1111",
      type: "depository",
      subtype: "checking",
    })
    .returning();
  await db
    .insert(forecastSettingsTable)
    .values({
      userId,
      householdId,
      bankSnapshotBalance: "1234.56",
      bankSnapshotAt: new Date(),
      bankSnapshotSource: "manual",
      bankSnapshotAccountId: acct!.id,
      bankSnapshotName: acct!.name,
      bankSnapshotMask: acct!.mask,
    })
    .onConflictDoUpdate({
      target: forecastSettingsTable.userId,
      set: {
        bankSnapshotBalance: "1234.56",
        bankSnapshotAt: new Date(),
        bankSnapshotSource: "manual",
        bankSnapshotAccountId: acct!.id,
        bankSnapshotName: acct!.name,
        bankSnapshotMask: acct!.mask,
      },
    });
  return { householdId, plaidAccountId: acct!.accountId, accountRowId: acct!.id };
}

/** The Register page with its account's ledger on it (there is no "Chase" heading any more). */
export async function expectChaseRegister(page: Page, timeout = 15_000): Promise<void> {
  await expect(page.getByTestId("page-register")).toBeVisible({ timeout });
  await expect(page.getByTestId("account-activity")).toBeVisible({ timeout });
}

/** A linked Amex card (made-up ids, no access), so the Cards page (`/amex`) has a card to open on. */
export async function provisionAmexCard(userId: string, opts: { mask?: string } = {}): Promise<{ householdId: string; plaidAccountId: string }> {
  const householdId = await provisionTestHousehold(userId);
  const suffix = Math.random().toString(36).slice(2, 8);
  const [item] = await db
    .insert(plaidItemsTable)
    .values({
      userId,
      householdId,
      itemId: `e2e-amex-item-${suffix}`,
      accessToken: "e2e-no-access",
      institutionName: "American Express",
      institutionSlug: "amex",
    })
    .returning();
  const [acct] = await db
    .insert(plaidAccountsTable)
    .values({
      userId,
      householdId,
      itemId: item!.id,
      accountId: `e2e-amex-acct-${suffix}`,
      name: "Harbor Card",
      mask: opts.mask ?? "4410",
      type: "credit",
      subtype: "credit card",
    })
    .returning();
  return { householdId, plaidAccountId: acct!.accountId };
}

/** Edit lives in the row's "More actions" menu now: open the menu, choose Edit. */
export async function openRowEdit(page: Page, txId: string): Promise<void> {
  await page.getByTestId(`button-row-menu-${txId}`).click();
  await page.getByTestId(`button-edit-tx-${txId}`).click();
}
