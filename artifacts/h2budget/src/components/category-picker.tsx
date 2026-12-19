import { useEffect, useState } from "react";
import { CATEGORY_DELETED, CATEGORY_NONE } from "@/lib/categoryLabel";
import { CategoryChooser } from "@/components/category-chooser";
import type { PickerCategory, Direction } from "@/lib/categoryGroups";
import { useSavedCardName } from "@/lib/savedCardNames";
import { cn } from "@/lib/utils";

export function defaultRememberPattern(description: string): string {
  const cleaned = description.replace(/[#*].*$/, "").trim();
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const head = tokens.slice(0, 2).join(" ");
  return (head || cleaned).slice(0, 40);
}

/** Values for the three system rows when the list has no real row for them yet. */
const NONE_VALUE = "__none";
const TRANSFER_VALUE = "__transfer";
const IGNORE_VALUE = "__ignore";

/**
 * A row's category picker: the app's ONE picker (`CategoryChooser`: search, groups, the keyboard). Uncategorized,
 * Transfer and Ignore sit under "Not spending" (Transfer and Ignore are disabled until the household has them);
 * every other category is grouped by what it is. A pick reports the id and the merchant pattern the server learns from
 * (never for Transfer or Ignore). `unsure` draws the orange ring.
 */
export function CategoryPicker({
  value,
  categories,
  description,
  onChange,
  testId,
  triggerClassName,
  unsure,
  direction,
  suggestedIds,
  amount,
}: {
  value: string | null;
  /** `undefined` = the list is still loading: the picker stays blank, never "Unknown". */
  categories: { id: string; name: string }[] | undefined;
  description?: string;
  onChange: (id: string | null, rememberPattern?: string | null) => void;
  testId?: string;
  /** Width override (default `w-52`). */
  triggerClassName?: string;
  unsure?: boolean;
  /** Money in or out: folds the groups that do not fit the row. */
  direction?: Direction;
  /** What the app already named for this row (a rule's or a proposal's category). */
  suggestedIds?: readonly string[];
  /** The row's amount, for a payment that equals exactly one loan's or bill's planned amount. */
  amount?: number | string | null;
}) {
  // The pick shows at once and stays until the row's own value has caught up (the refetch), so it never flashes back to the old
  // category in between. Dropped after a few seconds either way (a save that failed shows the real value again).
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (picked === undefined) return;
    if (picked === value) return void setPicked(undefined);
    const t = window.setTimeout(() => setPicked(undefined), 4000);
    return () => window.clearTimeout(t);
  }, [picked, value]);
  const shownValue = picked !== undefined ? picked : value;
  const savedName = useSavedCardName();
  const loading = categories === undefined;
  const list = categories ?? [];
  const uncategorizedCat = list.find((c) => c.name === "Uncategorized");
  const transferCat = list.find((c) => c.name === "Transfer");
  const ignoreCat = list.find((c) => c.name === "Ignore");
  const noneValue = uncategorizedCat?.id ?? NONE_VALUE;
  const pattern = description ? defaultRememberPattern(description) : "";
  const known = shownValue == null || list.some((c) => c.id === shownValue);

  const offered: PickerCategory[] | undefined = loading
    ? undefined
    : [
        ...list.map((c) => (c === uncategorizedCat || c === transferCat || c === ignoreCat ? { ...c, excludeFromBudget: true } : c)),
        ...(uncategorizedCat ? [] : [{ id: NONE_VALUE, name: CATEGORY_NONE, excludeFromBudget: true }]),
        ...(transferCat ? [] : [{ id: TRANSFER_VALUE, name: "Transfer", excludeFromBudget: true, disabled: true }]),
        ...(ignoreCat
          ? []
          : [{ id: IGNORE_VALUE, name: "Ignore", excludeFromBudget: true, disabled: true }]),
      ].map((c) =>
        c.id === ignoreCat?.id
          ? { ...c, title: "Keeps the transaction in your account balance but leaves it out of budgets and reports." }
          : c,
      );
  const current = loading ? "" : shownValue ?? noneValue;

  const pick = (v: string) => {
    if (v === NONE_VALUE) {
      setPicked(null);
      return onChange(null);
    }
    if (v === TRANSFER_VALUE || v === IGNORE_VALUE) return;
    setPicked(v);
    if (v === transferCat?.id || v === ignoreCat?.id) return onChange(v, null);
    onChange(v, pattern ? pattern : null);
  };

  const shownName = savedName(offered?.find((o) => o.id === (current === noneValue && !uncategorizedCat ? NONE_VALUE : current))?.name ?? "");
  return (
    <CategoryChooser
      value={current === noneValue && !uncategorizedCat ? NONE_VALUE : current}
      categories={offered}
      onChange={pick}
      unsure={unsure}
      direction={direction}
      suggestedIds={suggestedIds}
      amount={amount}
      fallbackLabel={known ? undefined : CATEGORY_DELETED}
      testId={testId ?? "button-category-picker"}
      title={pattern ? "Every pick teaches H2 this merchant, so its next charges file the same way. Transfer and Ignore are never learned." : undefined}
      ariaLabel={!loading && shownName ? `Category: ${shownName}` : "Category"}
      className={cn("w-52", triggerClassName)}
    />
  );
}
