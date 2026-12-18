import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { MappingRule, Category } from "@workspace/api-client-react";
import { Checkbox } from "@/components/ui/checkbox";
import { shortDateOfInstant } from "@/lib/dates";
import { Chip } from "@/ui";
import { RuleHistoryPopover } from "./RuleHistoryPopover";
import {
  ArrowUp,
  ArrowDown,
  GripVertical,
} from "lucide-react";

/**
 * The nudge-one-slot control. The kit has no button this small — a `btnLink`'s
 * ring and padding would be taller than the row it sits in — so this is a
 * bespoke shape, and like every bespoke control in the app it still starts
 * with `press` so it answers a click on the same frame as everything else.
 */
const stepBtn =
  "press flex h-5 w-6 items-center justify-center rounded-control text-neutral-400 hover:bg-platinum-3 hover:text-brand-navy disabled:pointer-events-none disabled:opacity-40";

export type RuleRowProps = {
  rule: MappingRule;
  category: Category | null;
  isFirst: boolean;
  isLast: boolean;
  isMatched: boolean;
  isWinner: boolean;
  reorderDisabled: boolean;
  dragDisabled: boolean;
  // Task #192 deep-link support: when set, the row is the target of a
  // ?focus=<ruleId> navigation from a transaction's "rule: <pattern>" chip.
  // `isFocused` is deterministic (purely from the URL param) — this is what
  // tests assert on via data-focused. `isHighlighted` is the transient
  // visual ring that fades after a few seconds. `setFocusRef` is the
  // callback ref the parent uses to scroll the row into view; it's
  // composed with the dnd-kit setNodeRef so both can coexist.
  isFocused: boolean;
  isHighlighted: boolean;
  setFocusRef: ((el: HTMLDivElement | null) => void) | null;
  isSelected: boolean;
  onToggleSelected: (id: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onStartEdit: (rule: MappingRule) => void;
  onDelete: (id: string) => void;
  /** (WP5b) Names a category for the History popover (null = no category). */
  categoryName: (id: string | null) => string;
};

export function SortableRuleRow({
  rule,
  category,
  isFirst,
  isLast,
  isMatched,
  isWinner,
  reorderDisabled,
  dragDisabled,
  isFocused,
  isHighlighted,
  setFocusRef,
  isSelected,
  onToggleSelected,
  onMove,
  onStartEdit,
  onDelete,
  categoryName,
}: RuleRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: rule.id, disabled: dragDisabled });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 10 : undefined,
    position: "relative",
    opacity: isDragging ? 0.6 : 1,
  };

  // ⚠️ Tint only, never a hue. Under the palette rule a row cannot say
  // anything with colour alone, so "winner" and "matched" each also carry a
  // chip that says the word — the platinum step just makes them findable.
  const stateBg = isHighlighted
    ? "ring-2 ring-brand-navy/50 bg-brand-wash/5"
    : isWinner
      ? "bg-platinum-3"
      : isMatched
        ? "bg-platinum-2"
        : "";

  return (
    <div
      ref={(el) => {
        setNodeRef(el);
        if (setFocusRef) setFocusRef(el);
      }}
      style={style}
      // ⚠️ No `press` here: dnd-kit drives this element's transform from
      // inline style, and a class-level transform transition would smear
      // every drag frame behind the pointer.
      className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-2 py-2 text-body transition-colors hover:bg-chrome-hover sm:grid-cols-[7.5rem_4rem_minmax(0,1fr)_auto] ${stateBg} ${
        isDragging ? "surface surface-raised ring-2 ring-brand-navy/40" : ""
      }`}
      data-testid={`rule-row-${rule.id}`}
      data-focused={isFocused ? "true" : undefined}
      data-selected={isSelected ? "true" : undefined}
    >
      {/* # : select, drag, nudge, and the priority the highest match wins by. */}
      <span className="order-2 flex items-center gap-1 sm:order-none">
        <Checkbox
          checked={isSelected}
          onCheckedChange={() => onToggleSelected(rule.id)}
          aria-label={`Select rule ${rule.pattern}`}
          data-testid={`rule-select-${rule.id}`}
        />
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...listeners}
          {...attributes}
          disabled={dragDisabled}
          className={`flex h-7 w-5 touch-none items-center justify-center text-neutral-400 hover:text-brand-navy ${
            dragDisabled ? "cursor-not-allowed opacity-40" : "cursor-grab active:cursor-grabbing"
          }`}
          title={dragDisabled ? "Clear the search to drag" : "Drag to reorder (use arrow keys when focused)"}
          aria-label={`Drag to reorder ${rule.pattern}`}
          data-testid={`rule-drag-${rule.id}`}
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <span className="flex flex-col">
          <button
            type="button"
            className={stepBtn}
            disabled={isFirst || reorderDisabled}
            onClick={() => onMove(rule.id, -1)}
            data-testid={`rule-up-${rule.id}`}
            title={dragDisabled ? "Clear the search to reorder" : "Move up"}
            aria-label={`Move rule ${rule.pattern} up`}
          >
            <ArrowUp className="h-3 w-3" />
          </button>
          <button
            type="button"
            className={stepBtn}
            disabled={isLast || reorderDisabled}
            onClick={() => onMove(rule.id, 1)}
            data-testid={`rule-down-${rule.id}`}
            title={dragDisabled ? "Clear the search to reorder" : "Move down"}
            aria-label={`Move rule ${rule.pattern} down`}
          >
            <ArrowDown className="h-3 w-3" />
          </button>
        </span>
        <span
          className="min-w-[1.5rem] text-center fig text-micro text-secondary-ink"
          title="Priority — the highest match wins"
          data-testid={`rule-priority-${rule.id}`}
        >
          {rule.priority}
        </span>
      </span>
      <span className="hidden text-secondary-ink sm:block">{matchWord(rule.matchType)}</span>
      <span className="order-1 col-span-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 sm:order-none sm:col-span-1">
        <span className="min-w-0 truncate font-medium text-foreground">
          <span className="font-normal text-secondary-ink sm:hidden">{matchWord(rule.matchType)} </span>
          {rule.pattern}
        </span>
        <span className="sr-only" data-testid={`rule-category-${rule.id}`}>
          {category?.name ?? "Uncategorized"}
        </span>
        {rule.updatedAt ? (
          <span
            className="whitespace-nowrap text-micro text-secondary-ink"
            title="The last time this rule's pattern, match, category or priority was changed"
            data-testid={`rule-edited-${rule.id}`}
          >
            edited {shortDateOfInstant(rule.updatedAt)}
          </span>
        ) : null}
        <RuleHistoryPopover ruleId={rule.id} pattern={rule.pattern} categoryName={categoryName} />
        {isWinner ? <Chip tone="good">Winner</Chip> : isMatched ? <Chip>Match</Chip> : null}
      </span>
      <span className="order-3 flex items-center gap-3 sm:order-none">
        <button
          type="button"
          className="press text-label font-medium text-foreground"
          onClick={() => onStartEdit(rule)}
          data-testid={`rule-edit-btn-${rule.id}`}
          title="Edit"
          aria-label={`Edit rule ${rule.pattern}`}
        >
          Edit
        </button>
        <button
          type="button"
          className="press text-label font-medium text-foreground"
          onClick={() => onDelete(rule.id)}
          data-testid={`rule-delete-${rule.id}`}
          title="Delete — undo appears for a few seconds"
          aria-label={`Delete rule ${rule.pattern}`}
        >
          Delete
        </button>
      </span>
    </div>
  );
}

function matchWord(matchType: string): string {
  if (matchType === "starts_with") return "Starts with";
  if (matchType === "exact") return "Equals";
  return "Contains";
}
