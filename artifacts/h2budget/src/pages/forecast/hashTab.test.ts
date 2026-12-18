import { describe, it, expect } from "vitest";
import { hashTabRedirect } from "./hashTab";

describe("hashTabRedirect (D6)", () => {
  it("sends /forecast#bucket to Reconcile, where the review list now lives", () => {
    expect(hashTabRedirect("#bucket")).toBe("/banking");
  });
  it("leaves every other hash alone", () => {
    expect(hashTabRedirect("")).toBeNull();
    expect(hashTabRedirect("#register")).toBeNull();
  });
});
