import { describe, it, expect } from "vitest";
import { buildCardRespeller, type CardWordAccount } from "../lib/watch/cardWords";

const card = (o: Partial<CardWordAccount>): CardWordAccount => ({ type: "credit", subtype: "credit card", ...o });
const everyday = card({ accountId: "a1", name: "Sample Rewards Preferred®", officialName: "Sample Rewards Preferred Card", institutionName: "Harbor Express", mask: "6641" });
const prefs = { names: { a1: "Everyday" }, brands: {} };

describe("buildCardRespeller", () => {
  const fix = buildCardRespeller([everyday], prefs);
  it("raw product name + middle dots becomes the title", () => {
    expect(fix("Sample Rewards Preferred® ··6641: interest of $12 charged on Dec 10.")).toBe("Everyday ••6641: interest of $12 charged on Dec 10.");
  });
  it("institution name + bullets becomes the title", () => {
    expect(fix("Harbor Express ••6641 is $196 higher than a week ago.")).toBe("Everyday ••6641 is $196 higher than a week ago.");
  });
  it("the short name with middle dots gets the bullets", () => {
    expect(fix("Everyday ··6641 is late.")).toBe("Everyday ••6641 is late.");
  });
  it("already-right text and other cards are unchanged", () => {
    expect(fix("Everyday ••6641 is fine.")).toBe("Everyday ••6641 is fine.");
    expect(fix("Harbor Express ••9999 is higher.")).toBe("Harbor Express ••9999 is higher.");
    expect(fix("Nothing about cards.")).toBe("Nothing about cards.");
  });
  it("a name with ® and parentheses works", () => {
    const f = buildCardRespeller([card({ accountId: "p", name: "Sample (Plus)® Card", mask: "1111" })]);
    expect(f("Sample (Plus)® Card ··1111 is up.")).toBe("Sample (Plus) Card ••1111 is up.");
  });
  it("two cards with the same digits resolve to their own title by label", () => {
    const f = buildCardRespeller([card({ accountId: "x", name: "Alpha Card", mask: "4321" }), card({ accountId: "y", name: "Beta Card", mask: "4321" })]);
    expect(f("Alpha Card ··4321 and Beta Card ••4321")).toBe("Alpha Card ••4321 and Beta Card ••4321");
    const g = buildCardRespeller([card({ accountId: "x", name: "Alpha Card", mask: "4321" }), card({ accountId: "y", name: "Beta Card", mask: "4321" })], { names: { x: "Gold", y: "Silver" }, brands: {} });
    expect(g("Alpha Card ··4321 and Beta Card ••4321")).toBe("Gold ••4321 and Silver ••4321");
  });
  it("a label shared by two cards with the same digits is left alone", () => {
    const f = buildCardRespeller([card({ accountId: "x", name: "Twin Card", mask: "4321" }), card({ accountId: "y", name: "Twin Card", mask: "4321" })], { names: { x: "Gold", y: "Silver" }, brands: {} });
    expect(f("Twin Card ··4321 is up.")).toBe("Twin Card ··4321 is up.");
  });
  it("bank accounts are not touched", () => {
    const f = buildCardRespeller([{ accountId: "c", name: "Harbor Checking", type: "depository", subtype: "checking", mask: "2222" }]);
    expect(f("Harbor Checking ··2222 is low.")).toBe("Harbor Checking ··2222 is low.");
  });
  it("the saved debt name counts as an old label", () => {
    const f = buildCardRespeller([{ ...everyday, debtName: "Old Debt Name" }], prefs);
    expect(f("Old Debt Name ••6641 is due.")).toBe("Everyday ••6641 is due.");
  });
});
