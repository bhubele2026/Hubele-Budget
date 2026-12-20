// The home page's extra answers, from the same invented household (fixture.mjs).
// Every name and amount is made up.
import * as fx from "./fixture.mjs";
import * as L from "./ledger.mjs";
import { needsYou } from "./needsYou.mjs";

// Scenario for this request (set by the middleware from the x-scenario header). Invented figures only.
export const state = { scenario: "under" };
const has = (w) => state.scenario.split(",").includes(w);

export function spine() {
  const s = fx.spine();
  // The top-bar count, the Cards chip and the Register chip are all the one counted set (`needsYou().ids`).
  const ids = new Set(needsYou().ids);
  const card = L.ALL.filter((t) => ids.has(t.id) && t.plaidAccountId !== fx.CHECKING.externalId).length;
  return { ...s, reviewCount: ids.size, reviewCountCard: card, reviewCountOther: ids.size - card, debt: { ...s.debt, paidDownMtd: 400, confirmedPaymentsMtd: 400 } };
}

export const settings = { preferences: {} };

const CARD_A = { debtId: "debt-card-a", name: "Card A" };
const CARD_B = { debtId: "debt-card-b", name: "Card B" };
// `owedAfter`: what is still owed after that Friday (the real plan carries it on every week; the line is drawn from it).
const OWED_AFTER = { "2026-11-13": 46860, "2026-11-20": 46260 };
const week = (date, paid, targets) => ({ date, owedAfter: OWED_AFTER[date] ?? 46260, planned: 600, room: paid, due: paid, paid, basis: "curve", answered: false, nextTarget: CARD_A, targets: targets ?? [{ ...CARD_A, amount: paid, paidOff: false }], paidOff: [] });
const TWO = (a, b) => [{ ...CARD_A, amount: a, paidOff: true }, { ...CARD_B, amount: b, paidOff: false }];
export function avalancheWeekly() {
  const base = {
    cadence: "weekly", weekday: 5, monthlyTarget: 2600, targetWeekly: 600, cashBuffer: fx.CASH_BUFFER,
    weeks: [week("2026-11-13", 450), week("2026-11-20", 600)],
    payoffs: [], debtFreeDate: null, curveThrough: "2027-02-08", ranOutOfTime: false, lastPaid: null,
  };
  if (has("topay2")) return { ...base, weeks: [week("2026-11-13", 450, TWO(250, 200)), week("2026-11-20", 600)] };
  if (has("paid2") || has("paidmulti") || has("paid1")) {
    const answered = { ...week("2026-11-13", 0, []), answered: true };
    const next = has("paid1") ? week("2026-11-20", 600) : week("2026-11-20", 600, TWO(350, 250));
    const lastPaid = has("paidmulti")
      ? { id: "rec-1", date: "2026-11-13", total: 450, undoable: true, targets: [{ ...CARD_A, amount: 250, linked: false, paidOff: true }, { ...CARD_B, amount: 200, linked: true, paidOff: false }] }
      : { id: "rec-1", date: "2026-11-13", total: 450, undoable: true, targets: [{ ...CARD_A, amount: 450, linked: has("paid1"), paidOff: false }] };
    return { ...base, weeks: [answered, next], lastPaid };
  }
  return base;
}

export const amexSummary = { purchases: { amount: null } };
