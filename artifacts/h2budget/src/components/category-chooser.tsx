import { FadeSwap } from "@/components/fade-swap";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCategoryPickerData } from "@/hooks/use-category-picker-data";
import { useSavedCardName } from "@/lib/savedCardNames";
import { buildEntries, suggestByAmount, type Direction, type PickerCategory, type PickerEntry } from "@/lib/categoryGroups";
import { categorySelect, categorySelectUnsure } from "@/ui";
import { cn } from "@/lib/utils";

/** The closed control's words when nothing is chosen. */
export const PICK_A_CATEGORY = "Pick a category";

type Row =
  | { type: "option"; id: string; value: string; label: string; disabled?: boolean; title?: string; groupKey: string }
  | { type: "fold"; id: string; foldId: string; label: string; open: boolean };

type ListProps = {
  value: string;
  categories: ReadonlyArray<PickerCategory>;
  direction?: Direction;
  suggestedIds?: readonly string[];
  amount?: number | string | null;
  leading?: ReadonlyArray<{ value: string; label: string }>;
  clearLabel?: string;
  footer?: ReactNode;
  /** A test id for every option: one string, or made from the option's value. */
  optionTestId?: string | ((value: string) => string);
  searchTestId?: string;
};

/**
 * ⭐ THE ONE CATEGORY PICKER. A button that opens a searchable, grouped list (Suggested · Weekly spending · Everyday
 * spending · Bills · Cards and loans · Income · Not spending); money in or out folds the groups that do not
 * fit the row. It takes and gives exactly what the old native select did: the category's id (or the same special value),
 * "" for none. Groups come from `lib/categoryGroups.ts`, from data, never from a name.
 */
export function CategoryChooser(
  props: Omit<ListProps, "categories"> & {
    /** What the caller offers (`categories`) is `undefined` while the list loads: the control stays blank and disabled. */
    categories: ReadonlyArray<PickerCategory> | undefined;
    onChange: (value: string) => void;
    placeholder?: string;
    /** The closed control's words when the value is not in the list. */
    fallbackLabel?: string;
    unsure?: boolean;
    ariaLabel?: string;
    className?: string;
    disabled?: boolean;
    title?: string;
    testId?: string;
    onClick?: (e: MouseEvent<HTMLElement>) => void;
    /** Your own opener (a chip): one element that takes a ref and props. The default is the closed control. */
    trigger?: ReactNode;
  },
) {
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState("");
  const loading = props.categories === undefined;
  const chosen = props.categories?.find((c) => c.id === props.value);
  const leadingHit = props.leading?.find((l) => l.value === props.value);
  // ⭐ A card's category reads as the card does everywhere else ("Platinum ••4410"), never its saved name.
  const savedName = useSavedCardName();
  const label = loading ? "" : (chosen ? savedName(chosen.name) : undefined) ?? leadingHit?.label ?? (props.value !== "" ? props.fallbackLabel ?? "" : "");
  const empty = !loading && label === "";

  const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (open || props.disabled || loading) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setFirst("");
      setOpen(true);
    } else if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      setFirst(e.key);
      setOpen(true);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) setFirst("");
        setOpen(o);
      }}
    >
      <PopoverTrigger asChild>
        {props.trigger ?? (
          <button
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label={props.ariaLabel ?? "Category"}
            disabled={props.disabled || loading}
            title={props.title}
            data-testid={props.testId}
            data-unsure={props.unsure ? "" : undefined}
            data-value={props.value}
            onClick={props.onClick}
            onKeyDown={onTriggerKey}
            className={cn(
              categorySelect.replace("soft-select ", ""),
              "inline-flex items-center gap-1 pr-2 text-left disabled:cursor-default disabled:opacity-60",
              props.unsure && categorySelectUnsure,
              props.className,
            )}
          >
            <span className={cn("min-w-0 flex-1 truncate", empty && "text-secondary-ink")} title={empty ? undefined : label}><FadeSwap value={empty ? "" : label}>{empty ? props.placeholder ?? PICK_A_CATEGORY : label}</FadeSwap></span>
            <ChevronDown aria-hidden className="size-3.5 shrink-0 text-secondary-ink" />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        className="flex max-h-[min(26rem,var(--radix-popover-content-available-height))] w-max min-w-[max(var(--radix-popover-trigger-width),17rem)] max-w-[min(30rem,var(--radix-popover-content-available-width),calc(100vw-1rem))] flex-col overflow-hidden p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
        data-testid="category-chooser-list"
      >
        {props.categories ? (
          <ChooserList
            {...props}
            categories={props.categories}
            initialQuery={first}
            onPick={(v) => {
              setOpen(false);
              props.onChange(v);
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** The open list. Mounted only while open, so its queries and state start fresh every time. */
export function ChooserList(props: ListProps & { initialQuery: string; onPick: (value: string) => void }) {
  const uid = useId();
  const [query, setQuery] = useState(props.initialQuery);
  const [active, setActive] = useState(0);
  const [folds, setFolds] = useState<ReadonlySet<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const data = useCategoryPickerData();
  const savedName = useSavedCardName();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // The caller's membership, enriched with kind / group from the shared list.
  const cats = useMemo<PickerCategory[]>(
    () => props.categories.map((c) => ({ ...(data.meta.get(c.id) ?? {}), ...c, name: savedName(c.name), kind: c.kind ?? data.meta.get(c.id)?.kind })),
    [props.categories, data.meta, savedName],
  );
  const suggestedIds = useMemo(
    () => [...(props.suggestedIds ?? []), ...(props.amount != null ? suggestByAmount(props.amount, data.candidates) : [])],
    [props.suggestedIds, props.amount, data.candidates],
  );
  const entries = useMemo<PickerEntry[]>(
    () => buildEntries(cats, { ctx: data.ctx, suggestedIds, direction: props.direction, query }),
    [cats, data.ctx, suggestedIds, props.direction, query],
  );

  const searching = query.trim() !== "";
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const pinned = searching ? [] : [...(props.leading ?? []), ...(props.clearLabel && props.value !== "" ? [{ value: "", label: props.clearLabel }] : [])];
    pinned.forEach((p) => out.push({ type: "option", id: `${uid}-p-${out.length}`, value: p.value, label: p.label, groupKey: "pinned" }));
    const pushGroup = (g: { key: string; items: PickerCategory[] }) =>
      g.items.forEach((c) => out.push({ type: "option", id: `${uid}-${g.key}-${c.id}`, value: c.id, label: c.name, disabled: c.disabled, title: c.title, groupKey: g.key }));
    for (const e of entries) {
      if (e.type === "group") pushGroup(e.group);
      else {
        const isOpen = folds.has(e.id);
        out.push({ type: "fold", id: `${uid}-${e.id}`, foldId: e.id, label: e.label, open: isOpen });
        if (isOpen) e.groups.forEach(pushGroup);
      }
    }
    return out;
  }, [entries, folds, searching, props.leading, props.clearLabel, props.value, uid]);

  const navigable = useMemo(() => rows.map((r, i) => (r.type === "option" && r.disabled ? -1 : i)).filter((i) => i >= 0), [rows]);
  const activeRow = rows[active];

  // Start on the chosen entry (or the first); a new search starts at its first hit.
  useEffect(() => {
    const i = searching ? -1 : rows.findIndex((r) => r.type === "option" && r.value === props.value && !r.disabled);
    setActive(i >= 0 ? i : navigable[0] ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, entries.length]);

  useEffect(() => {
    const el = activeRow ? document.getElementById(activeRow.id) : null;
    el?.scrollIntoView?.({ block: "nearest" });
  }, [active, activeRow]);

  const choose = (r: Row | undefined) => {
    if (!r) return;
    if (r.type === "fold") {
      setFolds((s) => {
        const n = new Set(s);
        if (n.has(r.foldId)) n.delete(r.foldId);
        else n.add(r.foldId);
        return n;
      });
      return;
    }
    if (r.disabled) return;
    props.onPick(r.value);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const pos = navigable.indexOf(active);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive(navigable[Math.min(navigable.length - 1, pos + 1)] ?? 0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(navigable[Math.max(0, pos - 1)] ?? 0);
    } else if ((e.key === "Home" || e.key === "End") && query === "") {
      e.preventDefault();
      setActive((e.key === "Home" ? navigable[0] : navigable[navigable.length - 1]) ?? 0);
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(rows[active]);
    }
  };

  const listId = `${uid}-list`;
  let lastGroup = "";
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-brand-line px-3">
        <Search aria-hidden className="size-3.5 shrink-0 text-secondary-ink" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search categories"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={activeRow?.id}
          aria-autocomplete="list"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKey}
          data-testid={props.searchTestId}
          placeholder="Search"
          className="h-10 min-w-0 flex-1 bg-transparent text-label text-foreground outline-none placeholder:text-secondary-ink"
        />
      </div>
      <div id={listId} role="listbox" aria-label="Categories" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
        {rows.length === 0 ? (
          <p className="px-3 py-3 text-label text-secondary-ink" data-testid="category-chooser-empty">
            No match
          </p>
        ) : null}
        {rows.map((r, i) => {
          if (r.type === "fold") {
            lastGroup = "";
            return (
              <div
                key={r.id}
                id={r.id}
                role="option"
                aria-selected={false}
                aria-expanded={r.open}
                data-testid={`category-chooser-${r.foldId}`}
                data-active={i === active ? "" : undefined}
                onMouseMove={() => i !== active && setActive(i)}
                onClick={() => choose(r)}
                className={cn(
                  "mx-1 flex min-h-9 cursor-pointer items-center gap-2 rounded-control px-2 text-label text-secondary-ink",
                  i === active && "bg-chip-bg text-foreground",
                )}
              >
                <ChevronRight aria-hidden className={cn("size-3.5 shrink-0", r.open && "rotate-90")} />
                <span className="min-w-0 flex-1 truncate" title={r.label}>{r.label}</span>
              </div>
            );
          }
          const heading = r.groupKey !== lastGroup && r.groupKey !== "pinned" ? groupHeading(entries, r.groupKey) : null;
          lastGroup = r.groupKey;
          const selected = r.value === props.value;
          return (
            <div key={r.id} role="presentation">
              {heading ? (
                <div role="presentation" className="px-3 pb-1 pt-2.5 text-micro font-medium uppercase tracking-label text-secondary-ink" data-testid={`category-chooser-heading-${r.groupKey}`}>
                  {heading}
                </div>
              ) : null}
              <div
                id={r.id}
                role="option"
                data-testid={typeof props.optionTestId === "function" ? props.optionTestId(r.value) : props.optionTestId}
                aria-selected={selected}
                aria-disabled={r.disabled || undefined}
                title={r.title ?? r.label}
                data-value={r.value}
                data-group={r.groupKey}
                data-active={i === active ? "" : undefined}
                onMouseMove={() => !r.disabled && i !== active && setActive(i)}
                onClick={() => choose(r)}
                className={cn(
                  "mx-1 flex min-h-9 cursor-pointer items-center gap-2 rounded-control px-2 text-label text-foreground",
                  i === active && "bg-chip-bg",
                  r.disabled && "cursor-default opacity-50",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{r.label}</span>
                {selected ? <Check aria-hidden className="size-3.5 shrink-0 text-brand-navy" /> : null}
              </div>
            </div>
          );
        })}
      </div>
      {props.footer ? <div className="shrink-0 border-t border-brand-line px-3 py-1.5 text-micro text-secondary-ink">{props.footer}</div> : null}
    </>
  );
}

function groupHeading(entries: PickerEntry[], key: string): string | null {
  for (const e of entries) {
    if (e.type === "group" && e.group.key === key) return e.group.label;
    if (e.type === "fold") for (const g of e.groups) if (g.key === key) return g.label;
  }
  return null;
}
