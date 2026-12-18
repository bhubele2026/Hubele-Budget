import { describe, it, expect } from "vitest";
import { bankMatches } from "@/lib/bankMatches";
import { niceTicks, tickLabel } from "./ForecastLine";
import { nextPayday } from "./OverviewChecking";

describe("bankMatches (Banking's `=` rule, over the spine's copy of its check)", () => {
  it("a matching check matches", () => {
    expect(bankMatches({ status: "matches", difference: "0.00", bank: "10.00", h2: "10.00" }).state).toBe("matches");
  });
  it("two equal figures match even when the stored check says off_by; the old check is history only", () => {
    const r = bankMatches({ status: "off_by", difference: "20.00", checkedAt: "2030-01-01T10:00:00Z", bank: "100.00", h2: "100" });
    expect(r.state).toBe("matches");
    expect(r.difference).toBeNull();
    expect(r.history).toEqual({ checkedAt: "2030-01-01T10:00:00Z", difference: 20 });
    expect(bankMatches({ status: "not_checked", difference: null, bank: "10.00", h2: "10" }).state).toBe("matches");
  });
  it("unequal figures are off by their own difference, whatever the stored check says", () => {
    expect(bankMatches({ status: "off_by", difference: "20.00", bank: "90", h2: "125" })).toMatchObject({ state: "off", difference: 35 });
    expect(bankMatches({ status: "not_checked", difference: null, bank: "90", h2: "125" })).toMatchObject({ state: "off", difference: 35, history: null });
    expect(bankMatches({ status: "matches", difference: null, bank: "90", h2: "125" })).toMatchObject({ state: "off", difference: 35 });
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
  it("the next payday is the cash signal's own paycheck answer (one-time deposits never name it); none reads null", () => {
    expect(nextPayday({ payday: { date: "2030-01-16" } })).toBe("2030-01-16");
    expect(nextPayday({ payday: null })).toBeNull();
    expect(nextPayday({})).toBeNull();
    expect(nextPayday(undefined)).toBeNull();
  });
});
