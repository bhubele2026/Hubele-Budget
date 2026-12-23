import { describe, it, expect } from "vitest";
import { checkingAccountIds } from "./forecastRegister";

describe("checkingAccountIds with two checking accounts", () => {
  it("counts every account the server lists", () => {
    const ids = checkingAccountIds({ checkingAccountExternalId: "bank-a", checkingAccountExternalIds: ["bank-a", "bank-b"] } as never);
    expect([...ids]).toEqual(["bank-a", "bank-b"]);
  });
  it("one account reads as before", () => {
    expect([...checkingAccountIds({ checkingAccountExternalId: "bank-a" } as never)]).toEqual(["bank-a"]);
  });
});
