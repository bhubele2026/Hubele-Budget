import { onItsWayFor } from "../lib/onItsWay";
import type { OnItsWayFacts } from "./types";

// (Watch: on its way) ONE READ of what is held against checking: the one function that decides it (`lib/onItsWay.ts`).
// Read-only and free: no bank call, no model call, no write.
export async function loadOnItsWayFacts(householdId: string, ownerUserId: string, todayISO: string): Promise<OnItsWayFacts> {
  const held = await onItsWayFor(householdId, ownerUserId);
  return { today: todayISO, rows: held.rows.map((r) => ({ id: r.id, date: r.date, cents: r.cents, card: r.accountName ?? "A card", mask: r.mask })) };
}
