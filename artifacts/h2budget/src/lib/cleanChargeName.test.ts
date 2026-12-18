import { describe, expect, it } from "vitest";
import { cleanChargeName } from "./cleanChargeName";

describe("cleanChargeName", () => {
  it("drops a trailing letters-and-digits reference", () => {
    expect(cleanChargeName("Sample Bank Online Pmt Ca0a5bcfaa6c447")).toBe("Sample Bank Online Pmt");
    expect(cleanChargeName("Acme Utility  Pmt  #A1B2C3D4E5F6")).toBe("Acme Utility Pmt");
  });
  it("drops a trailing long digit run", () => {
    expect(cleanChargeName("Example Water 482915037")).toBe("Example Water");
  });
  it("leaves ordinary names alone", () => {
    expect(cleanChargeName("Maple Street Market")).toBe("Maple Street Market");
    expect(cleanChargeName("Gym 24 Hour")).toBe("Gym 24 Hour");
    expect(cleanChargeName("Streaming Plus Dec2026")).toBe("Streaming Plus Dec2026");
  });
  it("never returns an empty name", () => {
    expect(cleanChargeName("Ca0a5bcfaa6c447")).toBe("Ca0a5bcfaa6c447");
    expect(cleanChargeName("")).toBe("");
  });
});
