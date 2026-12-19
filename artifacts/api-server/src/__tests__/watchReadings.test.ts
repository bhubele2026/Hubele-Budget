// (Fix pass 3, H1 items 1 and 2) The readings rules, pinned on invented figures.
import { describe, it, expect } from "vitest";
import { quotedLook, rolledIntoNext, weekPair, isBankReading, type PlanLook, type BankReading } from "../monitor/watchReadings";
import { detectCardCreep } from "../monitor/detectors/cardCreep";
import { detectDebtPace } from "../monitor/detectors/debtPace";
import type { WatchFacts } from "../monitor/types";
import { calmFacts } from "./_helpers/monitorFacts";

const dayOf = (at: Date | string): string => new Date(new Date(at).getTime() - 6 * 3600 * 1000).toISOString().slice(0, 10); // Chicago winter: UTC-6

describe("item 1: the missed payment is quoted at the amount of the FIRST look on the payment day", () => {
  const look = (ranAt: string, due: number, after: PlanLook["after"] = null): PlanLook => ({ ranAt: new Date(ranAt), due, after });

  it("takes the first look of the day, not a later larger one", () => {
    const looks = [look("2026-12-18T20:00:00Z", 18040), look("2026-12-18T13:00:00Z", 118.4), look("2026-12-18T15:00:00Z", 900), look("2026-12-17T22:00:00Z", 55)];
    expect(quotedLook(looks, "2026-12-18", dayOf)!.due).toBe(118.4);
  });

  it("with no look on the day, the last look before it", () => {
    const looks = [look("2026-12-16T22:00:00Z", 40), look("2026-12-17T22:00:00Z", 55)];
    expect(quotedLook(looks, "2026-12-18", dayOf)!.due).toBe(55);
    expect(quotedLook([], "2026-12-18", dayOf)).toBeNull();
  });
});

describe("item 1: the miss closes only when the NEXT payment grew by what was missed", () => {
  const missed = { date: "2026-12-18", due: 118.4 };
  const then = { date: "2026-12-25", due: 400 };

  it("a new paycheck (the next payment did not grow): stays open", () => {
    expect(rolledIntoNext(missed, { date: "2026-12-25", due: 400 }, then)).toBe(false);
    expect(rolledIntoNext(missed, { date: "2026-12-25", due: 518.38 }, then)).toBe(false); // two cents short
  });

  it("grew by the missed amount (to the cent): rolled in, closed", () => {
    expect(rolledIntoNext(missed, { date: "2026-12-25", due: 518.4 }, then)).toBe(true);
    expect(rolledIntoNext(missed, { date: "2026-12-25", due: 518.39 }, then)).toBe(true); // one cent short is allowed
    expect(rolledIntoNext(missed, { date: "2026-12-25", due: 900 }, then)).toBe(true);
  });

  it("a look stored before the next figure was recorded cannot be judged: closed", () => {
    expect(rolledIntoNext(missed, { date: "2026-12-25", due: 400 }, null)).toBe(true);
  });

  it("no next payment listed now: it was not carried, stays open; a next payment on another day cannot be compared: closed", () => {
    expect(rolledIntoNext(missed, null, then)).toBe(false);
    expect(rolledIntoNext(missed, { date: "2027-01-01", due: 400 }, then)).toBe(true);
  });

  it("the finding's words come from the amount of that day", () => {
    const facts = { ...calmFacts(), watch: { debt: { weekly: true, nextWeek: null, missedWeek: { date: "2026-12-18", due: 118.4 } } } as unknown as WatchFacts };
    const f = detectDebtPace(facts) as unknown as Array<{ payload: { summary: string } }>;
    expect(f[0]!.payload.summary).toBe("The avalanche payment of $118 for Dec 18 is not marked paid.");
  });
});

describe("item 2: a card's week-ago figure must be a real bank reading", () => {
  const TODAY = "2026-12-19";
  // `day` is the day of the look; the stamp is the bank's own last update, by default the same day
  const row = (day: string, balance: number, stamp: string | null = `${day}T15:00:00Z`): BankReading => ({ day, balance, lastBalanceUpdate: stamp });

  it("a reading counts only when the bank's stamp is from the day of the look or the day before", () => {
    expect(isBankReading(row("2026-12-12", 1, "2026-12-12T15:00:00Z"), dayOf)).toBe(true);
    expect(isBankReading(row("2026-12-12", 1, "2026-12-11T15:00:00Z"), dayOf)).toBe(true);
    expect(isBankReading(row("2026-12-12", 1, "2026-12-10T15:00:00Z"), dayOf)).toBe(false);
    expect(isBankReading(row("2026-12-12", 1, null), dayOf)).toBe(false);
  });

  it("pairs a reading from today or yesterday with one from 6 to 8 days back", () => {
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-12", 1000)], TODAY, dayOf)).toMatchObject({ today: 1040, weekAgo: 1000 });
    expect(weekPair([row("2026-12-18", 1040), row("2026-12-11", 1000)], TODAY, dayOf)).toMatchObject({ today: 1040, weekAgo: 1000 });
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-13", 1000)], TODAY, dayOf)).toMatchObject({ today: 1040, weekAgo: 1000 });
  });

  it("a stale value recorded a week back (a page view re-wrote an old balance) is no reading", () => {
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-12", 500, "2026-11-01T15:00:00Z")], TODAY, dayOf)).toBeNull();
    // and a stale value today is none either
    expect(weekPair([row("2026-12-19", 1040, "2026-11-11T15:00:00Z"), row("2026-12-12", 1000)], TODAY, dayOf)).toBeNull();
  });

  it("the window: 6 to 8 days back, nothing outside it", () => {
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-10", 1000)], TODAY, dayOf)).toBeNull();
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-14", 1000)], TODAY, dayOf)).toBeNull();
    expect(weekPair([row("2026-12-12", 1000), row("2026-12-17", 1010)], TODAY, dayOf)).toBeNull();
    expect(weekPair([], TODAY, dayOf)).toBeNull();
  });

  it("the same-day pick: the later look of the day wins, whatever order the rows come in", () => {
    // a 1 am look read 2,000 with yesterday's stamp; the 9 am look read 1,900 with today's: the pair uses 1,900
    const early: BankReading = { day: "2026-12-19", balance: 2000, lastBalanceUpdate: "2026-12-18T15:00:00Z", ranAt: "2026-12-19T07:00:00Z" };
    const late: BankReading = { day: "2026-12-19", balance: 1900, lastBalanceUpdate: "2026-12-19T15:00:00Z", ranAt: "2026-12-19T15:30:00Z" };
    const wk = row("2026-12-12", 1000);
    expect(weekPair([late, early, wk], TODAY, dayOf)).toMatchObject({ today: 1900, weekAgo: 1000 });
    expect(weekPair([early, late, wk], TODAY, dayOf)).toMatchObject({ today: 1900, weekAgo: 1000 });
  });

  it("the gap is measured from the reading used as now: 6 to 8 days before IT, never 5", () => {
    // now = yesterday's look (12-18); a reading from 12-13 is only 5 days before it: no pair
    expect(weekPair([row("2026-12-18", 1040), row("2026-12-13", 1000)], TODAY, dayOf)).toBeNull();
    expect(weekPair([row("2026-12-18", 1040), row("2026-12-12", 1000)], TODAY, dayOf)).toMatchObject({ today: 1040, weekAgo: 1000 });
    // with today's look as now, yesterday's is not used for the gap
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-18", 1030), row("2026-12-13", 1000)], TODAY, dayOf)).toMatchObject({ today: 1040, weekAgo: 1000 });
  });

  it("the pair carries the real gap in days (6, 7 or 8), and the words say it", () => {
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-11", 1000)], TODAY, dayOf)).toMatchObject({ days: 8 });
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-12", 1000)], TODAY, dayOf)).toMatchObject({ days: 7 });
    expect(weekPair([row("2026-12-19", 1040), row("2026-12-13", 1000)], TODAY, dayOf)).toMatchObject({ days: 6 });
    const mk = (days: number) => detectCardCreep({ ...calmFacts(), watch: { snapshots: { days: 8, hasBankCards: true, cards: [{ debtId: "d1", name: "Platinum Card ••4410", today: 1040, weekAgo: 1000, days }] } } as unknown as WatchFacts }) as unknown as Array<{ payload: { summary: string; facts: { days: number } } }>;
    expect(mk(8)[0]!.payload.summary).toBe("Platinum Card ••4410 is $40 higher than 8 days ago.");
    expect(mk(8)[0]!.payload.facts.days).toBe(8);
    expect(mk(7)[0]!.payload.summary).toBe("Platinum Card ••4410 is $40 higher than a week ago.");
  });

  it("no pair on a bank-fed card: the check RAN and found nothing (so an old finding closes); a $25 rise on a pair is one finding", () => {
    const mk = (cards: WatchFacts["snapshots"]["cards"], hasBankCards = true) => detectCardCreep({ ...calmFacts(), watch: { snapshots: { days: 8, cards, hasBankCards } } as unknown as WatchFacts });
    expect(mk([])).toEqual([]);
    // no bank-fed card at all: the check still RAN (so an old open finding closes on the next look)
    expect(mk([], false)).toEqual([]);
    expect(mk([{ debtId: "d1", name: "Platinum ••4410", today: 1024.99, weekAgo: 1000 }])).toEqual([]);
    const f = mk([{ debtId: "d1", name: "Platinum ••4410", today: 1025, weekAgo: 1000 }]) as unknown as Array<{ payload: { summary: string } }>;
    expect(f).toHaveLength(1);
    expect(f[0]!.payload.summary).toBe("Platinum ••4410 is $25 higher than a week ago.");
  });
});
