import { describe, it, expect } from "vitest";
import { needsYouWords } from "./needsYouWords";

describe("needsYouWords", () => {
  it("is singular for one and plural otherwise", () => {
    expect(needsYouWords(1)).toBe("1 needs you");
    expect(needsYouWords(2)).toBe("2 need you");
    expect(needsYouWords(8)).toBe("8 need you");
  });
});
