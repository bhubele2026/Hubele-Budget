// (Fix pass 3, H1 items 1 and 2) The two readings rules, pinned on invented figures.
import { describe, it, expect } from "vitest";
import { quotedDue, rolledIntoNext, weekPair } from "../monitor/watchReadings";
import { detectCardCreep } from "../monitor/detectors/cardCreep";
import { detectDebtPace } from "../monitor/detectors/debtPace";
import type { MonitorFacts, WatchFacts } from "../monitor/types";
import { calmFacts } from "./_helpers/monitorFacts";

const dayOf = (at: Date): string => new Date(at.getTime() - 6 * 3600 * 1000).toISOString().slice(0, 10); // Chicago winter: UTC-6

describe("item 1: the missed payment is quoted at the amount the plan showed that day", () => {
  const runs = [
    { ranAt: new Date("2026-12-18T20:00:00Z"), due: 118.4 }, // Dec 18, 2 pm: the plan that day
    { ranAt: new Date("2026-12-18T15:00:00Z"), due: 118.4 },
    { ranAt: new Date("2026-12-17T22:00:00Z"), due: 18040 }, // Dec 17: an older plan that listed Dec 18 at another amount
  ];
  it("takes the latest look made ON the payment day, not a figure from an earlier day", () => {
    expect(quotedDue(runs, "2026-12-18", dayOf)).toBe(118.4);
    // an earlier day's figure is used only when no look was made on the day
    expect(quotedDue([runs[2]!], "2026-12-18", dayOf)).toBe(18040);
    expect(quotedDue([], "2026-12-18", dayOf)).toBeNull();
  });

  it("the finding says the amount of that day", () => {
    const base = calmFacts();
    const facts: MonitorFacts = { ...base, watch: { debt: { weekly: true, nextWeek: null, missedWeek: { date: "2026-12-18", due: 118.4 } } } as unknown as WatchFacts };
    const f = detectDebtPace(facts) as unknown as Array<{ payload: { summary: string } }>;
    expect(f[0]!.payload.summary).toBe("The avalanche payment of $118 for Dec 18 is not marked paid.");
  });

  it("closes when the plan rolls the payment into the next one (the next payment is at least what was missed)", () => {
    const missed = { date: "2026-12-18", due: 118.4 };
    // Dec 25 now carries $9,210.75: the Dec 18 payment is in it, so the miss is closed.
    expect(rolledIntoNext(missed, { date: "2026-12-25", due: 9210.75 })).toBe(true);
    expect(rolledIntoNext(missed, { date: "2026-12-25", due: 118.4 })).toBe(true);
    // a next payment smaller by a cent, no next payment, or one that is not later: the miss stays open
    expect(rolledIntoNext(missed, { date: "2026-12-25", due: 118.39 })).toBe(false);
    expect(rolledIntoNext(missed, null)).toBe(false);
    expect(rolledIntoNext(missed, { date: "2026-12-18", due: 999 })).toBe(false);
  });
});

describe("item 2: a card's week-ago figure must be a real bank reading", () => {
  const TODAY = "2026-12-19";
  const row = (recordedOn: string, balance: number) => ({ recordedOn, balance });

  it("pairs a reading from today or yesterday with one from 6 to 8 days back", () => {
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-12", 1000)], TODAY)).toEqual({ today: 1040, weekAgo: 1000 });
    expect(weekPair([row("2026-12-18", 1040), row("2026-12-11", 1000)], TODAY)).toEqual({ today: 1040, weekAgo: 1000 });
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-13", 1000)], TODAY)).toEqual({ today: 1040, weekAgo: 1000 });
  });

  it("with no reading a week back there is no pair: a debt row 38 days stale is not a reading", () => {
    // the only older row is from 38 days ago: nothing was recorded a week back
    expect(weekPair([row("2026-12-19", 2210 + 100), row("2026-11-11", 100)], TODAY)).toBeNull();
    // just outside the window on either side
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-10", 1000)], TODAY)).toBeNull();
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-14", 1000)], TODAY)).toBeNull();
    // no reading today or yesterday
    expect(weekPair([row("2026-12-12", 1000), row("2026-12-17", 1010)], TODAY)).toBeNull();
    expect(weekPair([], TODAY)).toBeNull();
  });

  it("no pair, no finding; a $25 rise on a real pair is one finding", () => {
    const mk = (cards: WatchFacts["snapshots"]["cards"]) => detectCardCreep({ ...calmFacts(), watch: { snapshots: { days: 8, cards } } as unknown as WatchFacts });
    expect(mk([])).toEqual({ skipped: "no card has two bank readings a week apart yet" });
    expect(mk([{ debtId: "d1", name: "Platinum ••4410", today: 1024.99, weekAgo: 1000 }])).toEqual([]);
    const f = mk([{ debtId: "d1", name: "Platinum ••4410", today: 1025, weekAgo: 1000 }]) as unknown as Array<{ payload: { summary: string } }>;
    expect(f).toHaveLength(1);
    expect(f[0]!.payload.summary).toBe("Platinum ••4410 is $25 higher than a week ago.");
  });
});
