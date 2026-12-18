import { CATEGORY_DELETED, CATEGORY_NONE } from "@/lib/categoryLabel";
import { CategorySelect } from "@/ui";
import { cn } from "@/lib/utils";

export function defaultRememberPattern(description: string): string {
  const cleaned = description.replace(/[#*].*$/, "").trim();
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const head = tokens.slice(0, 2).join(" ");
  return (head || cleaned).slice(0, 40);
}

/** Select values for the three system rows when the list has no real row for them yet. */
const NONE_VALUE = "__none";
const TRANSFER_VALUE = "__transfer";
const IGNORE_VALUE = "__ignore";

/**
 * A row's category picker: the app's ONE picker (`CategorySelect`, a native select, so type-ahead and the keyboard work).
 * Uncategorized, Transfer and Ignore lead the list (Transfer and Ignore are disabled until the household has them);
 * every other category follows. A pick reports the id and the merchant pattern the server learns from (never for
 * Transfer or Ignore). `unsure` draws the orange ring.
 */
export function CategoryPicker({
  value,
  categories,
  description,
  onChange,
  testId,
  triggerClassName,
  unsure,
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
}) {
  const loading = categories === undefined;
  const list = categories ?? [];
  // The system rows are real categories when seeded; they lead the list instead of repeating in it.
  const uncategorizedCat = list.find((c) => c.name === "Uncategorized");
  const transferCat = list.find((c) => c.name === "Transfer");
  const ignoreCat = list.find((c) => c.name === "Ignore");
  const pickable = list.filter((c) => c.id !== uncategorizedCat?.id && c.id !== transferCat?.id && c.id !== ignoreCat?.id);
  const noneValue = uncategorizedCat?.id ?? NONE_VALUE;
  const pattern = description ? defaultRememberPattern(description) : "";
  const known = value == null || list.some((c) => c.id === value);

  const options = loading
    ? []
    : [
        { value: noneValue, label: CATEGORY_NONE },
        { value: transferCat?.id ?? TRANSFER_VALUE, label: "Transfer", disabled: !transferCat },
        {
          value: ignoreCat?.id ?? IGNORE_VALUE,
          label: "Ignore",
          disabled: !ignoreCat,
          title: "Keeps the transaction in your account balance but leaves it out of budgets and reports.",
        },
        ...pickable.map((c) => ({ value: c.id, label: c.name })),
        ...(known ? [] : [{ value: value as string, label: CATEGORY_DELETED, disabled: true }]),
      ];
  const current = loading ? "" : value ?? noneValue;

  const pick = (v: string) => {
    if (v === NONE_VALUE) return onChange(null);
    if (v === TRANSFER_VALUE || v === IGNORE_VALUE) return;
    if (v === transferCat?.id || v === ignoreCat?.id) return onChange(v, null);
    onChange(v, pattern ? pattern : null);
  };

  return (
    <CategorySelect
      value={current}
      options={options}
      onChange={pick}
      unsure={unsure}
      disabled={loading}
      testId={testId ?? "button-category-picker"}
      title={pattern ? "Every pick teaches H2 this merchant, so its next charges file the same way. Transfer and Ignore are never learned." : undefined}
      ariaLabel={current && !loading ? `Category: ${options.find((o) => o.value === current)?.label ?? ""}` : "Category"}
      className={cn("w-52", triggerClassName)}
    />
  );
}
