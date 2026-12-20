import { Chip } from "@/ui";
import { NAME_MAX, cutAtWord, type RowKind } from "./nextDays";

/**
 * A row's name on one line: the plain name cut at a word (the whole name on hover), then, when it is a debt payment, its kind
 * as one small quiet tag ("Min", "Extra") — never the word in the name as well. A due note, when there is one, follows.
 */
export function KindName({ name, kind, title, note, max = NAME_MAX }: { name: string; kind: RowKind | null; title: string; note?: string; max?: number }) {
  return (
    <span className="flex min-w-0 items-center gap-x-2 whitespace-nowrap">
      <span className="min-w-0 truncate text-foreground" title={title}>{cutAtWord(name, max)}</span>
      {kind ? (
        <Chip className="shrink-0 !px-2 !py-0 !font-normal !text-secondary-ink" data-testid="kind-tag">
          {kind}
        </Chip>
      ) : null}
      {note ? <span className="shrink-0 text-micro text-secondary-ink" data-testid="next-day-due-note">· {note}</span> : null}
    </span>
  );
}
