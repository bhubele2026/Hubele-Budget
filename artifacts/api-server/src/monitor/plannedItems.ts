import { merchantSignature } from "../lib/merchantNameExtract";

// What the household's active recurring items already plan: the merchant signatures they are named like and the
// (category, amount) pairs a charge can be "its category's plan". ONE function, read by the Watch's facts
// (`watchFacts.ts`) and by the card-plan check, so "planned" means the same thing in both.

const num = (v: string | number | null | undefined): number => (v === null || v === undefined ? 0 : Number(v));
const r2 = (n: number): number => Math.round(n * 100) / 100;

export interface PlannedItemRow {
  active: string | boolean | null;
  name: string;
  categoryId: string | null;
  amount: string | number | null;
}

export function plannedFromItems(items: ReadonlyArray<PlannedItemRow>): { signatures: string[]; items: Array<{ categoryId: string; amount: number }> } {
  const active = items.filter((i) => i.active === "true" || i.active === true);
  return {
    signatures: [...new Set(active.map((i) => merchantSignature(i.name)).filter((s) => s !== ""))],
    items: active.filter((i) => i.categoryId && Math.abs(num(i.amount)) > 0).map((i) => ({ categoryId: i.categoryId as string, amount: r2(Math.abs(num(i.amount))) })),
  };
}
