import { describe, it, expect } from "vitest";
import { BAR_SECTIONS, MORE_ITEMS, SECTIONS, isAtOrUnder, litTabOf, moreItemOf, sectionFor } from "./navModel";

describe("navModel (Stage 1, Watch W1): six buttons, ten tabs, Rules and Settings", () => {
  it("the bar is exactly Overview · Banking · Cards · Budget · Debt · Forecast, in that order", () => {
    expect(BAR_SECTIONS.map((s) => [s.name, s.href])).toEqual([
      ["Overview", "/home"],
      ["Banking", "/banking"],
      ["Cards", "/amex"],
      ["Budget", "/budget"],
      ["Debt", "/debt"],
      ["Forecast", "/forecast"],
    ]);
  });

  it("ten tabs across the six buttons: Overview, Banking, Cards and Forecast have two, the rest one", () => {
    expect(BAR_SECTIONS.flatMap((s) => s.tabs.map((t) => `${s.name}/${t.name} ${t.href}`))).toEqual([
      "Overview/Overview /home",
      "Overview/Watch /watch",
      "Banking/Reconcile /banking",
      "Banking/Register /transactions",
      "Cards/Cards /amex",
      "Cards/Get it back /amex/back",
      "Budget/Budget /budget",
      "Debt/Debt /debt",
      "Forecast/Forecast /forecast",
      "Forecast/Bills /bills",
    ]);
  });

  it("`···` lists Rules and Settings only", () => {
    expect(MORE_ITEMS.map((m) => [m.name, m.href])).toEqual([
      ["Rules", "/mapping-rules"],
      ["Settings", "/settings"],
    ]);
  });

  it('"Home" is never a label, and the first button is Overview', () => {
    expect(SECTIONS[0]!.name).toBe("Overview");
    const labels = SECTIONS.flatMap((s) => [s.name, ...s.tabs.map((t) => t.name)]);
    expect(labels.some((l) => /^home$/i.test(l) || /^dashboard$/i.test(l))).toBe(false);
  });

  it.each([
    ["/home", "overview"],
    ["/watch", "overview"],
    ["/banking", "banking"],
    ["/transactions", "banking"],
    ["/amex", "cards"],
    ["/budget", "budget"],
    ["/debt", "debt"],
    ["/forecast", "forecast"],
    ["/bills", "forecast"],
    ["/mapping-rules", "more"],
    ["/settings", "more"],
    // old routes belong to the button they will land in
    ["/review", "banking"],
    ["/review/categories", "banking"],
    ["/next/accounts/x", "banking"],
    ["/spending/week", "budget"],
    ["/allowances", "budget"],
    ["/avalanche", "debt"],
    ["/debts", "debt"],
    ["/forecast/overview", "forecast"],
    ["/next/forecast", "forecast"],
    ["/bills/all", "forecast"],
  ])("%s belongs to %s", (path, id) => {
    expect(sectionFor(path)?.id).toBe(id);
  });

  it("the longest owned path wins: /review is Banking's", () => {
    expect(sectionFor("/review")?.id).toBe("banking");
  });

  it("matches whole path segments only", () => {
    expect(isAtOrUnder("/bills/all", "/bills")).toBe(true);
    expect(isAtOrUnder("/billsx", "/bills")).toBe(false);
    expect(sectionFor("/billsx")).toBeNull();
    expect(sectionFor("/nope")).toBeNull();
  });

  it("the lit tab follows the route: Register on /transactions and /next/accounts, Reconcile on /banking and /review", () => {
    const banking = sectionFor("/banking");
    expect(litTabOf(banking, "/transactions")?.name).toBe("Register");
    expect(litTabOf(banking, "/next/accounts")?.name).toBe("Register");
    expect(litTabOf(banking, "/banking")?.name).toBe("Reconcile");
    expect(litTabOf(banking, "/review")?.name).toBe("Reconcile");
    expect(litTabOf(sectionFor("/bills/all"), "/bills/all")?.name).toBe("Bills");
    expect(litTabOf(sectionFor("/forecast/overview"), "/forecast/overview")?.name).toBe("Forecast");
  });

  it("moreItemOf names the page open under `···`", () => {
    expect(moreItemOf("/settings")?.name).toBe("Settings");
    expect(moreItemOf("/mapping-rules")?.name).toBe("Rules");
    expect(moreItemOf("/ask")).toBeNull();
  });
});
