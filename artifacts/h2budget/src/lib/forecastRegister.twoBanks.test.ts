import { describe, it, expect } from "vitest";
import { checkingAccountIds, reconcileReading } from "./forecastRegister";

describe("checkingAccountIds with two checking accounts", () => {
  it("counts every account the server lists", () => {
    const ids = checkingAccountIds({ checkingAccountExternalId: "bank-a", checkingAccountExternalIds: ["bank-a", "bank-b"] } as never);
    expect([...ids]).toEqual(["bank-a", "bank-b"]);
  });
  it("one account reads as before", () => {
    expect([...checkingAccountIds({ checkingAccountExternalId: "bank-a" } as never)]).toEqual(["bank-a"]);
  });
});

describe("reconcileReading", () => {
  const main = { balance: "1000.00", at: "2026-05-12T12:00:00.000Z", source: "plaid" };
  const together = { ...main, balance: "5000.00" };
  it("is both banks together, never the main bank's beside it", () => {
    const data = { checkingAccountExternalIds: ["bank-a", "bank-b"], bankSnapshot: main, cashSignal: { opening: { reading: together } } };
    expect(reconcileReading(data as never)?.balance).toBe("5000.00");
  });
  it("one account reads the main bank's, as before", () => {
    expect(reconcileReading({ bankSnapshot: main, cashSignal: { opening: { reading: together } } } as never)).toBe(main);
  });
});
