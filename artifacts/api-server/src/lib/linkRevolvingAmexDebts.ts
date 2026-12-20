import { and, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  debtsTable,
  plaidAccountsTable,
  plaidItemsTable,
  householdsTable,
  settingsTable,
} from "@workspace/db";
import { logger } from "./logger";
import { explicitPayoffMode } from "./cardPayoffMode";

/**
 * Minimum carried balance (USD) for a revolving Amex card to auto-move into
 * Avalanche. Keeps a pay-in-full card (Blue Cash ~$198) and charge cards
 * (Platinum, which report no APR) out of the sweep; a revolving card carrying
 * real debt (the Sky Card ~$10.5k) qualifies. Tunable.
 */
const AUTO_LINK_MIN_BALANCE = 1000;

/**
 * Auto-link revolving Amex credit cards to Avalanche debts — no typed numbers —
 * but ONLY a card the owner set to carry a balance (payoff choice `debt_plan`):
 * the household pays its cards in full, so a new card never becomes a debt on
 * its own. A card qualifies when Plaid reports BOTH an APR and a minimum
 * payment (the revolving-debt signal — charge cards like Platinum report
 * neither) AND a materially carried balance (>= AUTO_LINK_MIN_BALANCE, so a
 * paid-off card isn't grabbed). Every figure — balance, APR, minimum — comes
 * straight from the cached Plaid `/liabilities/get` fields on
 * `plaid_accounts`; nothing is invented (CLAUDE.md §1).
 *
 * Once a card is linked, `amexAnchor` drops debt-linked cards from the Amex
 * band (`bandCards = cards.filter(c => c.debtId == null)`), so the card leaves
 * the Amex page and shows in Avalanche automatically. Reversible: deleting the
 * debt returns the card to the band.
 *
 * Runs as a one-shot startup sweep (all households) AND on link/Sync scoped to
 * one household. Idempotent — already-linked cards are filtered out, and a race
 * that beats us to the link is caught as PlaidAccountAlreadyLinkedError.
 * Best-effort: errors are logged, never thrown, never block boot or a sync.
 */
export async function linkRevolvingAmexDebts(opts?: {
  householdId?: string;
}): Promise<{ scanned: number; linked: number; skipped: number }> {
  const summary = { scanned: 0, linked: 0, skipped: 0 };
  try {
    const conds = [
      // American Express items only (matches amexAnchor's discovery filter).
      sql`${plaidItemsTable.institutionSlug} ~* '(amex|american[-_\\s]*express)'`,
      eq(plaidAccountsTable.type, "credit"),
      sql`(${plaidAccountsTable.liabilityKind} is null or ${plaidAccountsTable.liabilityKind} = 'credit')`,
      // Not already linked to a debt (left-join yields null).
      isNull(debtsTable.id),
    ];
    if (opts?.householdId) {
      conds.push(eq(plaidAccountsTable.householdId, opts.householdId));
    }

    const rows = await db
      .select({
        account: getTableColumns(plaidAccountsTable),
        institutionName: plaidItemsTable.institutionName,
      })
      .from(plaidAccountsTable)
      .innerJoin(
        plaidItemsTable,
        eq(plaidAccountsTable.itemId, plaidItemsTable.id),
      )
      .leftJoin(debtsTable, eq(debtsTable.plaidAccountId, plaidAccountsTable.id))
      .where(and(...conds));

    summary.scanned = rows.length;
    if (rows.length === 0) return summary;

    // The owner's payoff choices, read by the OWNER's user id like every other reader.
    const households = [...new Set(rows.map((r) => r.account.householdId).filter((v): v is string => !!v))];
    const owners = households.length
      ? await db
          .select({ id: householdsTable.id, owner: householdsTable.ownerUserId })
          .from(householdsTable)
          .where(inArray(householdsTable.id, households))
      : [];
    const ownerOf = new Map(owners.map((o) => [o.id, o.owner] as const));
    const ownerIds = [...new Set(owners.map((o) => o.owner))];
    const prefRows = ownerIds.length
      ? await db
          .select({ userId: settingsTable.userId, preferences: settingsTable.preferences })
          .from(settingsTable)
          .where(inArray(settingsTable.userId, ownerIds))
      : [];
    const prefsOf = new Map(prefRows.map((p) => [p.userId, p.preferences] as const));
    const explicit = (householdId: string, accountId: string) => {
      const owner = ownerOf.get(householdId);
      return owner ? explicitPayoffMode(prefsOf.get(owner), accountId) : null;
    };
    // Debts with no Plaid link, by household and lower-cased name: a card linked again after a
    // disconnect takes its own debt back (adoption only, never a new debt).
    const unlinked = households.length
      ? await db
          .select({ householdId: debtsTable.householdId, name: debtsTable.name })
          .from(debtsTable)
          .where(and(inArray(debtsTable.householdId, households), isNull(debtsTable.plaidAccountId)))
      : [];
    const unlinkedNames = new Set(unlinked.map((d) => `${d.householdId}|${d.name.trim().toLowerCase()}`));

    // Lazy import breaks the module cycle: routes/plaid already imports
    // lib/plaidLiabilities (which calls this sweep on Sync). Resolving
    // createOrLinkDebtFromPlaidAccount at call time keeps the static graph
    // acyclic.
    const { createOrLinkDebtFromPlaidAccount, PlaidAccountAlreadyLinkedError, suggestedDebtName } =
      await import("../routes/plaid");

    for (const r of rows) {
      if (!r.account.householdId) {
        summary.skipped += 1;
        continue;
      }
      const hh = r.account.householdId;
      const choice = explicit(hh, r.account.accountId);
      // A card becomes a debt only when the OWNER set it to carry a balance (payoff choice
      // `debt_plan`) and Plaid shows a revolving balance. Otherwise the one thing allowed is
      // taking back the owner's own debt for this same card (same name, which carries the last
      // four) that lost its link when the connection was removed: adoption, never creation.
      const revolving =
        r.account.liabilityApr != null &&
        r.account.liabilityMinPayment != null &&
        r.account.liabilityBalance != null &&
        Number(r.account.liabilityBalance) >= AUTO_LINK_MIN_BALANCE;
      const wantsDebt = choice === "debt_plan" && revolving;
      const adoptName = `${hh}|${suggestedDebtName(r.account, r.institutionName).trim().toLowerCase()}`;
      const adopts = choice !== "in_full" && unlinkedNames.has(adoptName);
      if (!wantsDebt && !adopts) {
        summary.skipped += 1;
        continue;
      }
      try {
        const { action } = await createOrLinkDebtFromPlaidAccount({
          userId: r.account.userId,
          householdId: hh,
          account: r.account,
          institutionName: r.institutionName,
        });
        summary.linked += 1;
        logger.info(
          { plaidAccountId: r.account.id, action },
          "Auto-linked revolving Amex card to Avalanche",
        );
      } catch (err) {
        summary.skipped += 1;
        // A concurrent linker beat us to it — expected, not an error.
        if (err instanceof PlaidAccountAlreadyLinkedError) continue;
        logger.error(
          { err, plaidAccountId: r.account.id },
          "Auto-link revolving Amex card failed",
        );
      }
    }
    logger.info(summary, "Revolving-Amex auto-link sweep complete");
  } catch (err) {
    logger.error({ err }, "Revolving-Amex auto-link sweep failed");
  }
  return summary;
}
