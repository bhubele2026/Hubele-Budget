import { describe, expect, it } from "vitest";
import { buildDayRows, cutAtWord, splitKind } from "./nextDays";
import type { KindedEvent } from "@/lib/forecastEventKinds";

const ev = (date: string, label: string, amount: number, itemId?: string): KindedEvent => ({
  date, label, amount, itemId, kind: amount > 0 ? "payday" : "bill", dragged: false, occurrenceDate: date,
});

describe("splitKind", () => {
  it("takes the kind out of the name", () => {
    expect(splitKind("Harbor Card minimum")).toEqual({ name: "Harbor Card", kind: "Min" });
    expect(splitKind("Avalanche → 5 debts")).toEqual({ name: "5 debts", kind: "Extra" });
    expect(splitKind("Avalanche → Maple Card + Cobalt Card")).toEqual({ name: "Maple Card + Cobalt Card", kind: "Extra" });
  });
  it("leaves every other name alone", () => {
    expect(splitKind("Water & Sewer")).toEqual({ name: "Water & Sewer", kind: null });
    expect(splitKind("Avalanche")).toEqual({ name: "Avalanche", kind: null });
    expect(splitKind("minimum")).toEqual({ name: "minimum", kind: null });
  });
});

describe("cutAtWord", () => {
  it("keeps a short name and cuts a long one at a word", () => {
    expect(cutAtWord("Water & Sewer", 30)).toBe("Water & Sewer");
    expect(cutAtWord("Student Loan Servicing Company (Nelnet)", 30)).toBe("Student Loan Servicing…");
  });
  it("cuts a single long word where it stands, and never ends on a joiner", () => {
    expect(cutAtWord("Supercalifragilisticexpialidocious", 12)).toBe("Supercalifr…");
    expect(cutAtWord("Alpha Beta + Gamma Delta Epsilon", 14)).toBe("Alpha Beta…");
  });
});

describe("buildDayRows", () => {
  const series = [
    { rawDate: "2026-11-10", balance: 100 },
    { rawDate: "2026-11-11", balance: 50 },
    { rawDate: "2026-11-30", balance: 10 },
  ];
  const events = [ev("2026-11-11", "Card minimum", -20, "debt:1"), ev("2026-11-11", "Deposit", 30), ev("2026-11-11", "Rent", -60), ev("2026-11-30", "Late", -5)];
  it("money in first, then the larger outflows; first and last flags; the close from the curve", () => {
    const rows = buildDayRows(series, events, [], "2026-11-10", 14);
    expect(rows.map((r) => r.name)).toEqual(["Deposit", "Rent", "Card"]);
    expect(rows.map((r) => [r.first, r.last])).toEqual([[true, false], [false, false], [false, true]]);
    expect(rows.every((r) => r.close === 50)).toBe(true);
    expect(rows[2]!.kind).toBe("Min");
    expect(rows[2]!.title).toBe("Card minimum");
  });
  it("only the asked window", () => {
    expect(buildDayRows(series, events, [], "2026-11-10", 30).map((r) => r.date)).toContain("2026-11-30");
    expect(buildDayRows(series, events, [], "2026-11-10", 14).map((r) => r.date)).not.toContain("2026-11-30");
  });
});

// ── (ON ITS WAY) the held card payments, listed on their dates ──────────────────────────────────────────────────
import { ON_ITS_WAY, withOnItsWay, type DayRow } from "./nextDays";

describe("withOnItsWay", () => {
  const planned: DayRow[] = [
    { key: "2030-01-10-0", date: "2030-01-10", first: true, last: false, name: "Rent", kind: null, title: "Rent", amount: -900, close: 1500 },
    { key: "2030-01-10-1", date: "2030-01-10", first: false, last: true, name: "Water", kind: null, title: "Water", amount: -40, close: 1500 },
    { key: "2030-01-12-0", date: "2030-01-12", first: true, last: true, name: "Pay", kind: null, title: "Pay", amount: 2000, close: 3500 },
  ];
  const held = [
    { id: "b", date: "2030-01-09", name: "Online Payment - Thank You", amount: -120.5 },
    { id: "a", date: "2030-01-09", name: "Online Payment - Thank You", amount: -650 },
    { id: "c", date: "2030-01-10", name: "Card Payment", amount: -75 },
  ];

  it("nothing on its way: the very same rows", () => {
    expect(withOnItsWay(planned, [])).toBe(planned);
  });

  it("marks each held payment, on its own date, in date order; a day before today gets a day of its own", () => {
    const out = withOnItsWay(planned, held);
    expect(out.map((r) => `${r.date}|${r.name}|${r.kind ?? "-"}`)).toEqual([
      `2030-01-09|Online Payment - Thank You|${ON_ITS_WAY}`,
      `2030-01-09|Online Payment - Thank You|${ON_ITS_WAY}`,
      `2030-01-10|Card Payment|${ON_ITS_WAY}`,
      "2030-01-10|Rent|-",
      "2030-01-10|Water|-",
      "2030-01-12|Pay|-",
    ]);
    // the larger outflow first within its day; the day is printed once; only a real day carries a close
    expect(out.slice(0, 2).map((r) => r.amount)).toEqual([-650, -120.5]);
    expect(out.map((r) => r.first)).toEqual([true, false, true, false, false, true]);
    expect(out.map((r) => r.last)).toEqual([false, true, false, false, true, true]);
    expect(Number.isNaN(out[1]!.close)).toBe(true);
  });

  it("never touches the curve's own closes or the planned rows' amounts", () => {
    const out = withOnItsWay(planned, held).filter((r) => !r.held);
    expect(out.map((r) => [r.key, r.amount, r.close])).toEqual(planned.map((r) => [r.key, r.amount, r.close]));
  });
});
