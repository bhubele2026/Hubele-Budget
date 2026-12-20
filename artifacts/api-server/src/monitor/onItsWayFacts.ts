import type { OnItsWay } from "../lib/onItsWay";
import type { OnItsWayFacts } from "./types";

// (Watch: on its way) What is held against checking, as the forecast ledger carries it (`lib/onItsWay.ts`, the one function that
// decides it): the very holds the curve subtracts, so the finding and the figure cannot disagree. Pure: no bank call, no model
// call, no write, no second read. `todayISO` is the look's household day, the day the age of a hold is counted to.
export function onItsWayFactsOf(held: OnItsWay, todayISO: string): OnItsWayFacts {
  return { today: todayISO, rows: held.rows.map((r) => ({ id: r.id, date: r.date, cents: r.cents, card: r.accountName ?? "A card", mask: r.mask })) };
}
