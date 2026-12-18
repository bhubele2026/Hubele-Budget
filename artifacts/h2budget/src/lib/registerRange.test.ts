import { describe, expect, it } from "vitest";
import { shiftedRange } from "./registerRange";

const NOW = new Date("2026-12-18T18:00:00Z"); // Fri Dec 18, noon in Chicago

describe("the Register's window", () => {
  it("shift 0 is this week / month / year, as the ledger always had", () => {
    expect(shiftedRange("wk", 0, NOW)).toMatchObject({ from: "2026-12-13", to: "2026-12-19" });
    expect(shiftedRange("mo", 0, NOW)).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
    expect(shiftedRange("yr", 0, NOW)).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
  });
  it("a step back moves a whole week, month or year", () => {
    expect(shiftedRange("wk", -1, NOW)).toMatchObject({ from: "2026-12-06", to: "2026-12-12" });
    expect(shiftedRange("mo", -1, NOW)).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(shiftedRange("mo", -12, NOW)).toMatchObject({ from: "2025-12-01", to: "2025-12-31" });
    expect(shiftedRange("yr", -1, NOW)).toMatchObject({ from: "2025-01-01", to: "2025-12-31" });
  });
});
