import type { Category } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChooserList } from "@/components/category-chooser";

/**
 * Pick a household category in a dialog: the same searchable, grouped list as every other category picker
 * (`components/category-chooser.tsx`), open on a screen of its own.
 */
export function CategoryPickerDialog({
  open,
  onOpenChange,
  title = "Change category",
  description,
  categories,
  currentId,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  categories: readonly Category[];
  currentId?: string | null;
  onPick: (category: Category) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-hidden" data-testid="category-picker">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description ?? "Choose where this charge belongs."}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[60vh] min-h-0 flex-col overflow-hidden rounded-control ring-1 ring-brand-line" data-testid="category-list">
          {open ? (
            <ChooserList
              value={currentId ?? ""}
              categories={categories}
              optionTestId="category-option"
              searchTestId="category-search"
              onPick={(id) => {
                const c = categories.find((x) => x.id === id);
                if (c) onPick(c);
              }}
              initialQuery=""
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
