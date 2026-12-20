// ⭐ (click-in 2) THE LINES BEHIND A FUNNEL LAYER (and a River band): the pieces its plan and paid are added up from.
// `layerOf` (lib/budgetPicture.ts) is the one placing of a line in a layer; `buildBudgetPicture` adds each layer's plan and
// paid from it, and this lists the same lines, so `plan` and `paid` here equal the picture's layer figures to the cent.
// `cards` is the two card layers together (card and loan minimums, and the extra debt payment): the River's one "Cards and
// loans" node. Read only.
import { layerOf, readPictureLines, type FunnelLayerKey } from "./budgetPicture";

export type LayerRequest = FunnelLayerKey | "cards";

export async function buildLayerLines(
  ctx: { householdId: string; householdOwnerId: string; userId: string },
  monthStart: string,
  layer: LayerRequest,
) {
  const { lines } = await readPictureLines(ctx, monthStart);
  const want = layer === "cards" ? new Set<FunnelLayerKey>(["minimums", "extra"]) : new Set<FunnelLayerKey>([layer]);
  const pieces = lines
    .filter((l) => {
      const k = layerOf(l);
      return k !== null && want.has(k);
    })
    .map((l) => ({ categoryId: l.categoryId, name: l.name, plan: l.plan, paid: l.actual, cardPaid: l.cardPaid, over: l.over, noBudget: l.noBudget }))
    .sort((a, b) => Number(b.plan) - Number(a.plan) || Number(b.paid) - Number(a.paid) || a.name.localeCompare(b.name));
  const sum = (pick: (p: (typeof pieces)[number]) => string) => (pieces.reduce((t, p) => t + Math.round(Number(pick(p)) * 100), 0) / 100).toFixed(2);
  return { monthStart, layer, count: pieces.length, plan: sum((p) => p.plan), paid: sum((p) => p.paid), pieces };
}
