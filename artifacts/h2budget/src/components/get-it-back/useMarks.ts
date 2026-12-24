import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCreateGetItBackMark, useDeleteGetItBackMark, type GetItBack } from "@workspace/api-client-react/features";
import { householdToday } from "@/lib/householdDay";
import { toastWithActions } from "@/components/ui/action-toast";
import { useToast } from "@/hooks/use-toast";

const KEY = ["/api/cards/get-it-back"] as const;
let temp = 0;

/** What a use dated `usedOn` changes before the server answers: a perk gains it; a credit leaves Do now and reads used. */
export function withMark(d: GetItBack, ref: string, usedOn: string, id: string): GetItBack {
  const holds = (c: { periodStart: string; periodEnd: string }) => c.periodStart <= usedOn && usedOn <= c.periodEnd;
  const due = d.doNow.find((x) => x.ref === ref);
  const perk = d.perks.some((p) => p.ref === ref);
  return {
    ...d,
    summary: due
      ? { ...d.summary, creditsAvailable: Math.max(0, d.summary.creditsAvailable - due.left), credits: d.summary.credits + due.left, back: d.summary.back + due.left }
      : d.summary,
    doNow: d.doNow.filter((x) => x.ref !== ref),
    perks: d.perks.map((p) => (p.ref === ref ? { ...p, uses: p.uses + 1, marks: [...p.marks, { id, usedOn }] } : p)),
    schedule: d.schedule.map((row) =>
      row.ref !== ref
        ? row
        : {
            ...row,
            cells: row.cells.map((c) => {
              if (!holds(c)) return c;
              if (!perk) return { ...c, state: "used" as const, got: c.amount ?? c.got, marks: [{ id, usedOn }, ...c.marks] };
              const uses = c.uses + 1;
              return { ...c, uses, marks: [{ id, usedOn }, ...c.marks], state: uses >= (row.count ?? 1) ? ("used" as const) : ("partial" as const) };
            }),
          },
    ),
  };
}

/** Mark a use (dated today) and take it back. The perk updates on the press; the server's answer then replaces it. */
export function useMarks() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const patch = async (change: (d: GetItBack) => GetItBack) => {
    await qc.cancelQueries({ queryKey: KEY });
    const before = qc.getQueriesData<GetItBack>({ queryKey: KEY });
    qc.setQueriesData<GetItBack>({ queryKey: KEY }, (d) => (d ? change(d) : d));
    return before;
  };
  const undo = (before: Array<[readonly unknown[], GetItBack | undefined]> | undefined) => {
    for (const [k, v] of before ?? []) qc.setQueryData(k, v);
  };
  const failed = () => toast({ title: "That did not save", variant: "destructive" });

  const create = useCreateGetItBackMark({
    mutation: {
      onMutate: async ({ data }) => {
        const id = `temp-${++temp}`;
        return patch((d) => withMark(d, data.ruleRef, data.usedOn, id));
      },
      onError: (_e, _v, ctx) => {
        undo(ctx as Parameters<typeof undo>[0]);
        failed();
      },
      onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
    },
  });
  const remove = useDeleteGetItBackMark({
    mutation: {
      onMutate: async ({ id }) =>
        patch((d) => ({
          ...d,
          perks: d.perks.map((p) => (p.marks.some((m) => m.id === id) ? { ...p, uses: Math.max(0, p.uses - 1), marks: p.marks.filter((m) => m.id !== id) } : p)),
        })),
      onError: (_e, _v, ctx) => {
        undo(ctx as Parameters<typeof undo>[0]);
        failed();
      },
      onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
    },
  });
  // One mark per press: a rule's buttons are off while its request is out. The ref stops a second tap before React redraws.
  const out = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const createAsync = create.mutateAsync;
  const removeAsync = remove.mutateAsync;
  const removeMark = useCallback((id: string) => removeAsync({ id }), [removeAsync]);
  const used = useCallback(
    (ref: string) => {
      if (out.current.has(ref)) return;
      out.current.add(ref);
      setPending(new Set(out.current));
      const saved = createAsync({ data: { ruleRef: ref, usedOn: householdToday(new Date()) } });
      const done = () => {
        out.current.delete(ref);
        setPending(new Set(out.current));
      };
      saved.then(done, done); // a failure is said by onError
      // Undo waits for the save, so it can be pressed at once.
      toastWithActions({
        title: "Marked used",
        actions: [{ label: "Undo", onClick: () => void saved.then((m) => removeAsync({ id: m.id })).catch(() => {}), "data-testid": "gib-undo" }],
      });
    },
    [createAsync, removeAsync],
  );
  return { used, remove: removeMark, pending };
}
