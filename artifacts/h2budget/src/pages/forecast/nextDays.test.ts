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
