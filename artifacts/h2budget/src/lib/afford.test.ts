import { describe, it, expect } from "vitest";
import { parseDollars } from "./afford";

describe("typed dollars", () => {
  it("parseDollars is canonical or null", () => {
    expect(parseDollars("$1,234.5")).toBe("1234.50");
    expect(parseDollars("120")).toBe("120.00");
    expect(parseDollars("12.345")).toBeNull();
    expect(parseDollars("abc")).toBeNull();
    expect(parseDollars("")).toBeNull();
  });
});
