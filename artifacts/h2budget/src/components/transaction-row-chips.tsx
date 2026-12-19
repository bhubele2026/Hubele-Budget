import { useMemo, type ReactNode } from "react";
import { Wand2, X } from "lucide-react";
import type { Transaction } from "@workspace/api-client-react";
import { CategoryChooser } from "@/components/category-chooser";
import { displayAmount } from "@/lib/amountDisplay";
import { directionOfAmount } from "@/lib/categoryGroups";

export type TxRowCategory = { id: string; name: string };

// (#868) One chip style across the whole row cluster, replacing the earlier
// multi-colour rainbow. Now the kit's `.chip` token, so a ledger chip and a
// chip anywhere else in the app are the same object.
//
// ⚠️ `gray` IS THE RIGHT TONE FOR ALL OF THESE. Under the palette rule deep
// orange means something is wrong, and a category name or a Transfer marker
// is not a problem — spending the alarm colour on them is what makes a real
// alarm unreadable. The chip's TEXT carries the state.
export const CHIP_BASE = "chip gray";
export const CHIP_INTERACTIVE = `${CHIP_BASE} press cursor-pointer hover:bg-platinum-5`;

// (#742) Keyword → list of category-name substrings to surface as suggestions
// when a transaction is uncategorized. The first existing category whose name
// matches any of the substrings (case-insensitive) wins. Designed to cover the
// debt-bearing April Chase rows (Synchrony, Chase autopay, Upstart, Dept of
// Education) plus a handful of common merchants. Lives alongside
// `CategorizeChip` because that's the only consumer.
const SUGGESTION_RULES: { match: string[]; targets: string[] }[] = [
  { match: ["synchrony"], targets: ["Synchrony", "Ashley", "Mattress", "PayPal Credit", "Misc / Buffer"] },
  { match: ["upstart"], targets: ["Upstart", "Misc / Buffer"] },
  { match: ["chase credit", "chase autopay"], targets: ["Chase Sapphire", "Chase Freedom", "Chase", "Misc / Buffer"] },
  { match: ["dept education", "dept of ed", "nelnet"], targets: ["Student Loan", "Nelnet", "Dept of Ed", "Misc / Buffer"] },
  { match: ["intuit"], targets: ["Intuit", "Misc / Buffer"] },
  { match: ["affirm"], targets: ["Affirm", "Misc / Buffer"] },
  { match: ["american express", "amex"], targets: ["American Express", "Amex", "Misc / Buffer"] },
  { match: ["discover"], targets: ["Discover", "Misc / Buffer"] },
  { match: ["capital one"], targets: ["Capital One", "Misc / Buffer"] },
  { match: ["paymthly", "pypl paymthly", "paypal credit"], targets: ["PayPal Credit", "Synchrony", "Misc / Buffer"] },
  { match: ["applecard", "apple card"], targets: ["Apple Card", "Misc / Buffer"] },
  { match: ["credit one"], targets: ["Credit One", "Misc / Buffer"] },
  { match: ["figure"], targets: ["Figure", "HELOC", "Misc / Buffer"] },
  { match: ["uw credit union"], targets: ["Hannah", "Car Payments", "Misc / Buffer"] },
  { match: ["toyota"], targets: ["Toyota", "Car Payments"] },
  { match: ["lakeview"], targets: ["Mortgage", "Lakeview"] },
  { match: ["madison gas", "city of madison"], targets: ["Utilities", "MGE"] },
  { match: ["verizon"], targets: ["Phone", "Utilities", "Verizon"] },
  { match: ["state farm"], targets: ["Insurance", "State Farm"] },
  { match: ["trustage"], targets: ["Insurance", "TruStage"] },
  { match: ["metro market", "costco", "walmart"], targets: ["Groceries", "Shopping"] },
  { match: ["kwik trip"], targets: ["Gas", "Transportation"] },
  { match: ["starbucks", "dunkin", "doordash", "mooyah"], targets: ["Dining", "Coffee", "Restaurants"] },
  { match: ["paypal purchase", "stitchfix", "aldo", "shen zhen", "brghtwhl"], targets: ["Shopping"] },
  { match: ["paramount", "adobe", "ancestry", "playstation", "nintendo"], targets: ["Subscriptions"] },
];

function suggestCategories(
  description: string,
  categories: TxRowCategory[],
): TxRowCategory[] {
  const hay = (description ?? "").toLowerCase();
  const out: TxRowCategory[] = [];
  const seen = new Set<string>();
  for (const rule of SUGGESTION_RULES) {
    if (!rule.match.some((m) => hay.includes(m))) continue;
    for (const target of rule.targets) {
      const needle = target.toLowerCase();
      const hit = categories.find(
        (c) => c.name.toLowerCase().includes(needle) && !seen.has(c.id),
      );
      if (hit) {
        out.push(hit);
        seen.add(hit.id);
        if (out.length >= 3) return out;
      }
    }
  }
  return out;
}

const REMEMBERS = "Remembers this merchant.";

/** The row's amount as the screen shows it (an Amex workbook row is stored the other way round). */
const shownAmount = (tx: Transaction) => displayAmount(tx.amount, null, tx.source);

/**
 * Task #451 — Inline category override surfaced on rows that already
 * have a category (whether assigned by a mapping rule or set manually).
 * The category badge itself acts as the picker trigger so changing the
 * category is one click instead of opening the pencil/edit dialog.
 * Picking a new category routes through the same `onPick` handler the
 * uncategorized-row `CategorizeChip` uses (`handleQuickCategorize`),
 * so the same PATCH flow, "Categorized" toast, ruleAction-aware undo,
 * and bulk-recategorize prompts all fire identically.
 */
function InlineCategoryPicker({
  tx,
  currentName,
  categories,
  onPick,
}: {
  tx: Transaction;
  currentName: string;
  categories: TxRowCategory[];
  onPick: (categoryId: string) => void;
}) {
  return (
    <CategoryChooser
      value={tx.categoryId ?? ""}
      categories={categories}
      direction={directionOfAmount(shownAmount(tx))}
      amount={shownAmount(tx)}
      footer={REMEMBERS}
      // Skip the no-op PATCH when the user picks the category the row already has — avoids a misleading
      // "Categorized" toast and the server's mapping-rule auto-learn / repoint side effects.
      onChange={(id) => id !== tx.categoryId && onPick(id)}
      optionTestId={(id) => `option-inline-category-${tx.id}-${id}`}
      trigger={
        <span
          role="button"
          tabIndex={0}
          className={`${CHIP_INTERACTIVE} max-w-[13rem] truncate`}
          data-testid={`badge-category-${tx.id}`}
          title="Change category"
        >
          {currentName}
        </span>
      }
    />
  );
}

function CategorizeChip({
  tx,
  categories,
  onPick,
}: {
  tx: Transaction;
  categories: TxRowCategory[];
  onPick: (categoryId: string) => void;
}) {
  const suggestions = useMemo(
    () => suggestCategories(tx.description, categories),
    [tx.description, categories],
  );
  const top = suggestions[0];
  const picker = (trigger: ReactNode) => (
    <CategoryChooser
      value=""
      categories={categories}
      direction={directionOfAmount(shownAmount(tx))}
      amount={shownAmount(tx)}
      suggestedIds={suggestions.map((s) => s.id)}
      footer={REMEMBERS}
      onChange={(id) => id && onPick(id)}
      trigger={trigger}
    />
  );
  if (top) {
    return (
      <span className="inline-flex items-center gap-1">
        <button
          type="button"
          className={`${CHIP_INTERACTIVE} inline-flex items-center gap-1`}
          onClick={() => onPick(top.id)}
          title="Categorize and remember this merchant"
          data-testid={`badge-suggest-${tx.id}`}
        >
          {/* The verb stays: without it this chip is indistinguishable from
              the applied-category chip on the row above it. */}
          <Wand2 className="h-3 w-3" /> Use {top.name}
        </button>
        {picker(
          <button type="button" className={CHIP_INTERACTIVE} data-testid={`badge-uncategorized-${tx.id}`}>
            Other…
          </button>,
        )}
      </span>
    );
  }
  return picker(
    <button type="button" className={`${CHIP_INTERACTIVE} inline-flex items-center gap-1`} data-testid={`badge-uncategorized-${tx.id}`}>
      <Wand2 className="h-3 w-3" /> Categorize
    </button>,
  );
}

export interface TransactionRowChipsProps {
  tx: Transaction;
  categories: TxRowCategory[];
  /** Map of categoryId → category name, used to render the inline picker label. */
  categoryById: Map<string, string>;
  onQuickCategorize: (tx: Transaction, categoryId: string) => void;
  onClearTransfer: (tx: Transaction) => void;
  /** Optional slot for the per-call-site matched-rule chip placement. */
  matchedRuleChip?: ReactNode;
}

/**
 * Task #741/#742 — Shared row-chip cluster used by both the pending and
 * posted day-group blocks on the Transactions page (and any other surface
 * that wants to render the same category picker / transfer pill cluster). The two earlier inline copies had
 * already drifted once (#740), so this component is now the single source
 * of truth — the only per-block difference (matched-rule chip placement) is
 * passed in as a slot. (#868) The source + status chips now live alongside
 * this cluster on the page, styled with the same shared CHIP_BASE.
 */
export function TransactionRowChips({
  tx,
  categories,
  categoryById,
  onQuickCategorize,
  onClearTransfer,
  matchedRuleChip,
}: TransactionRowChipsProps) {
  return (
    <>
      {tx.categoryId && categoryById.get(tx.categoryId) && (
        <InlineCategoryPicker
          tx={tx}
          currentName={categoryById.get(tx.categoryId)!}
          categories={categories}
          onPick={(catId) => onQuickCategorize(tx, catId)}
        />
      )}
      {matchedRuleChip}
      {!tx.categoryId && (
        <CategorizeChip
          tx={tx}
          categories={categories}
          onPick={(catId) => onQuickCategorize(tx, catId)}
        />
      )}
      {!tx.isTransfer && tx.isTransferUserOverridden && (
        <span
          className={CHIP_BASE}
          data-testid={`badge-transfer-overridden-cleared-${tx.id}`}
          title="You cleared the auto-Transfer flag on this row. Future syncs won't re-add it."
        >
          Manually set
        </span>
      )}
      {tx.isTransfer && (
        <span
          className={`${CHIP_BASE} inline-flex items-center gap-1`}
          data-testid={`badge-transfer-${tx.id}`}
          title={
            tx.isTransferUserOverridden
              ? "Manually set — won't be re-flagged on the next sync"
              : undefined
          }
        >
          Transfer
          {tx.isTransferUserOverridden && (
            <span
              aria-hidden="true"
              data-testid={`badge-transfer-overridden-${tx.id}`}
              className="-ml-0.5"
            >
              *
            </span>
          )}
          <button
            type="button"
            aria-label="Clear Transfer flag"
            data-testid={`button-clear-transfer-${tx.id}`}
            className="press -mr-0.5 ml-0.5 inline-flex items-center justify-center rounded-control hover:text-brand-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
            onClick={(e) => {
              e.stopPropagation();
              onClearTransfer(tx);
            }}
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      )}
    </>
  );
}
