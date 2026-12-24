import { useQueryClient } from "@tanstack/react-query";
import { useCreateGetItBackMark, useDeleteGetItBackMark, type GetItBack } from "@workspace/api-client-react/features";
import { householdToday } from "@/lib/householdDay";
import { useToast } from "@/hooks/use-toast";

const KEY = ["/api/cards/get-it-back"] as const;
let temp = 0;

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
        return patch((d) => ({
          ...d,
          perks: d.perks.map((p) => (p.ref === data.ruleRef ? { ...p, uses: p.uses + 1, marks: [...p.marks, { id, usedOn: data.usedOn }] } : p)),
        }));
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
  return {
    used: (ref: string) => create.mutate({ data: { ruleRef: ref, usedOn: householdToday(new Date()) } }),
    remove: (id: string) => remove.mutateAsync({ id }),
  };
}
