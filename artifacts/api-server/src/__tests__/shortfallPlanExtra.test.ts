import { describe, it, expect } from "vitest";
import {
  computePosition,
  lowestUntilPaydayPlanExtraAfter,
  PLAN_EXTRA_ITEM_ID,
  addDaysISO,
  type PositionEvent,
  type PositionInputs,
} from "@workspace/avalanche-core";
import { detectShortfall } from "../monitor/detectors/shortfall";
import { AVALANCHE_EXTRA_EVENT_ITEM_ID } from "../lib/debtMinSchedule";
import { calmFacts } from "./_helpers/monitorFacts";
import type { MonitorFacts } from "../monitor/types";

// Cedar Hollow, made-up figures. Today is Wed 2026-10-07; payday is Fri 2026-10-09; cushion 500.
// The plan's own extra payment ("avalanche:extra") dated ON payday is paid after the paycheck lands,
// so the shortfall check reads payday's balance without it. Nothing in `computePosition` changes.

const TODAY = "2026-10-07";
const PAYDAY = "2026-10-09";
const curve = (balances: number[]) => balances.map((b, i) => ({ date: addDaysISO(TODAY, i), balance: b.toFixed(2) }));
const ev = (date: string, amount: number, kind: PositionEvent["kind"], itemId: string, label: string): PositionEvent => ({
  date,
  amount,
  kind,
  itemId,
  label,
});
const paycheck = ev(PAYDAY, 3000, "income", "pay", "Paycheck");
const extra = (date: string) => ev(date, -2000, "expense", PLAN_EXTRA_ITEM_ID, "Avalanche payment → Harbor Card");

function inputs(daily: number[], events: PositionEvent[]): PositionInputs {
  return {
    todayISO: TODAY,
    daily: curve(daily),
    events,
    incomeItems: [{ id: "pay", amount: "3000", frequency: "biweekly", active: true }],
    cashBuffer: "500",
    reservesHeld: 0,
    weekCap: null,
    weekRows: [],
    freshness: { stale: false, staleReason: null, asOfBank: "2026-10-07T13:00:00.000Z" },
    status: "ready",
  };
}

/** The monitor's facts for these inputs, built the way `loadMonitorFacts` builds them. */
function factsOf(i: PositionInputs): MonitorFacts {
  return calmFacts({ todayISO: TODAY, position: computePosition(i), paydayLow: lowestUntilPaydayPlanExtraAfter(i) });
}

describe("shortfall_before_income: the plan's extra payment on payday is paid after the paycheck", () => {
  it("the id is the ledger's own", () => {
    expect(PLAN_EXTRA_ITEM_ID).toBe(AVALANCHE_EXTRA_EVENT_ITEM_ID);
  });

  it("1. extra + bill on payday, low 900 before payday: no finding (old position said -640)", () => {
    const i = inputs([900, 1400, 2360], [ev(PAYDAY, -40, "expense", "bill-a", "Water"), extra(PAYDAY), paycheck]);
    const p = computePosition(i);
    // computePosition is untouched: payday read before its paycheck, extra and all.
    expect(p.lowestUntilPayday).toBe("-640.00");
    expect(p.lowestUntilPaydayDate).toBe(PAYDAY);
    expect(lowestUntilPaydayPlanExtraAfter(i)).toEqual({ lowest: "900.00", date: TODAY });
    expect(detectShortfall(factsOf(i))).toHaveLength(0);
  });

  it("2. a big bill on payday still fires, prints 200 not -1800, on payday", () => {
    const i = inputs([1500, 1400, 1200], [ev(PAYDAY, -1200, "expense", "bill-b", "Rent"), extra(PAYDAY), paycheck]);
    expect(computePosition(i).lowestUntilPayday).toBe("-1800.00");
    const [f] = detectShortfall(factsOf(i));
    expect(f).toMatchObject({ kind: "shortfall_before_income", dedupeKey: `shortfall_before_income:household:${PAYDAY}` });
    expect(f!.payload).toMatchObject({ lowestUntilPayday: 200, cashBuffer: 500, shortBy: 300, lowestDate: PAYDAY });
  });

  it("3. a plan extra two days before payday counts: fires with 300 on that day", () => {
    const i = inputs([300, 350, 3350], [extra(TODAY), paycheck]);
    expect(lowestUntilPaydayPlanExtraAfter(i)).toEqual({ lowest: "300.00", date: TODAY });
    const [f] = detectShortfall(factsOf(i));
    expect(f!.payload).toMatchObject({ lowestUntilPayday: 300, shortBy: 200, lowestDate: TODAY });
  });

  it("4. no plan extra on payday: identical to the position, old figures pinned", () => {
    const i = inputs([900, 450, 3410], [ev(PAYDAY, -40, "expense", "bill-a", "Water"), paycheck]);
    const p = computePosition(i);
    expect(p.lowestUntilPayday).toBe("410.00");
    expect(lowestUntilPaydayPlanExtraAfter(i)).toEqual({ lowest: p.lowestUntilPayday, date: p.lowestUntilPaydayDate });
    const [f] = detectShortfall(factsOf(i));
    expect(f!.payload).toMatchObject({ lowestUntilPayday: 410, shortBy: 90, lowestDate: PAYDAY });
  });

  it("a debt minimum on payday still counts before the paycheck", () => {
    const i = inputs([1500, 1400, 1200], [ev(PAYDAY, -1200, "expense", "debt:11111111", "Harbor Card minimum"), paycheck]);
    expect(lowestUntilPaydayPlanExtraAfter(i)).toEqual({ lowest: "-1800.00", date: PAYDAY });
  });

  it("with no paydayLow the detector reads the position as before", () => {
    const f = detectShortfall(calmFacts({ position: computePosition(inputs([900, 450, 3410], [paycheck])) }));
    expect(f).toHaveLength(1);
    expect(f[0]!.payload).toMatchObject({ lowestUntilPayday: 410, lowestDate: PAYDAY });
  });
});
