import { describe, it, expect } from "vitest";
import { bankMatches } from "@/lib/bankMatches";
import { niceTicks, tickLabel } from "./ForecastLine";
import { nextPayday } from "./OverviewChecking";

describe("bankMatches (Banking's `=` rule, over the spine's copy of its check)", () => {
  it("a matching check matches", () => {
    expect(bankMatches({ status: "matches", difference: "0.00", bank: "10.00", h2: "10.00" }).state).toBe("matches");
  });
  it("two figures that agree to the cent match unless the check says off_by", () => {
    expect(bankMatches({ status: "not_checked", difference: null, bank: "10.00", h2: "10" }).state).toBe("matches");
    expect(bankMatches({ status: "off_by", difference: "0.00", bank: "10.00", h2: "10.00" }).state).not.toBe("matches");
  });
  it("off by a difference says how much; known but unlike says differs; unknown says unknown", () => {
    expect(bankMatches({ status: "off_by", difference: "35.00", bank: "90", h2: "125" })).toEqual({ state: "off", difference: 35 });
    expect(bankMatches({ status: "not_checked", difference: null, bank: "90", h2: "125" }).state).toBe("differs");
    expect(bankMatches({ status: "not_checked", difference: null, bank: null, h2: "125" }).state).toBe("unknown");
  });
});

describe("the forecast line's helpers", () => {
  it("short axis labels and round ticks from zero", () => {
    expect(tickLabel(6000)).toBe("$6K");
    expect(tickLabel(4500)).toBe("$4.5K");
    expect(tickLabel(750)).toBe("$750");
    expect(tickLabel(0)).toBe("$0");
    const t = niceTicks(0, 5300);
    expect(t[0]).toBe(0);
    expect(t[t.length - 1]!).toBeGreaterThanOrEqual(5300);
    expect(t.length).toBeLessThanOrEqual(6);
    expect(niceTicks(-400, 900)[0]).toBeLessThanOrEqual(-400);
  });
  it("the next payday is the soonest positive planned item on or after today (bank rows are not paydays)", () => {
    const items = [
      { date: "2030-01-09", amount: "1900.00" },
      { date: "2030-01-12", amount: "-1200.00" },
      { date: "2030-01-14", amount: "50.00", kind: "bank_row" },
      { date: "2030-01-25", amount: "1900.00" },
      { date: "2030-01-16", amount: "1500.00" },
    ];
    expect(nextPayday({ dayItems: items }, "2030-01-10")).toBe("2030-01-16");
    expect(nextPayday({ events: items }, "2030-01-17")).toBe("2030-01-25");
    expect(nextPayday({ events: [] }, "2030-01-10")).toBeNull();
    expect(nextPayday(undefined, "2030-01-10")).toBeNull();
  });
});
