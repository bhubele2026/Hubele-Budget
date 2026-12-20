// (New bank, item D) THE RULE TABLE for a card's name and accent, and for telling cards apart. The server's
// `amexCardLabel` (avalanche-core) must give the same answer for every row here.
import { describe, expect, it } from "vitest";
import { cardAccentKey, cardLabel, cardWordOf, ownCardName, tellApart } from "./amexBrand";
import { amexCardTabs } from "./amexCardTabs";

const label = (plaidName: string | null, extra: { names?: Record<string, string>; brands?: Record<string, string> } = {}) =>
  cardLabel({ accountId: "a1", plaidName, ...extra });

describe("a card's label comes from its own name", () => {
  const table: Array<[string, string]> = [
    ["Platinum Card®", "Platinum"],
    ["PLATINUM CARD", "Platinum"],
    ["Gold Card", "Gold"],
    ["Blue Cash Everyday", "Blue Cash"],
    ["Blue Cash Preferred®", "Blue Cash"],
    ["Delta SkyMiles® Gold Card", "Delta"],
    ["Delta SkyMiles Blue", "Delta"],
    ["Green Card", "Green"],
    ["Hilton Honors Card", "Hilton"],
    ["Marriott Bonvoy Brilliant", "Bonvoy"],
  ];
  it.each(table)("%s reads %s", (own, shown) => {
    expect(label(own)).toBe(shown);
  });

  it("an unknown card shows its own account name, never Platinum", () => {
    expect(label("Everyday Rewards Visa")).toBe("Everyday Rewards Visa");
    expect(label("CASH MAGNET")).toBe("Cash Magnet");
    expect(label("  Card   B ")).toBe("Card B");
    expect(label("Card A")).not.toBe("Platinum");
    expect(label(null)).toBe("Card");
    expect(label("")).toBe("Card");
  });

  it("the household's own name wins, then a tier chosen by hand, then the card's name", () => {
    expect(label("Gold Card", { names: { a1: "Travel" } })).toBe("Travel");
    expect(label("Gold Card", { brands: { a1: "silver" } })).toBe("Platinum");
    expect(label("Platinum Card", { brands: { a1: "blue" } })).toBe("Blue Cash");
    expect(label("Card A", { brands: { a1: "gold" } })).toBe("Gold");
    expect(label("Gold Card", { names: { a1: "  " } })).toBe("Gold");
  });

  it("a word must be a whole word", () => {
    expect(cardWordOf("Bluebird")).toBeNull();
    expect(cardWordOf("Goldman Rewards")).toBeNull();
    expect(ownCardName("Goldman Rewards")).toBe("Goldman Rewards");
  });
});

describe("a card's accent", () => {
  const key = (plaidName: string, serverBrand?: string, brands?: Record<string, string>) => cardAccentKey({ accountId: "a1", plaidName, serverBrand, brands });
  it("the two original cards keep theirs", () => {
    expect(key("Card A", "blue")).toBe("blue");
    expect(key("Card B", "silver")).toBe("silver");
    expect(key("Blue Cash Everyday", "blue")).toBe("blue");
    expect(key("Platinum Card", "silver")).toBe("silver");
    expect(key("Card B", "gold")).toBe("silver");
  });
  it("new cards take their own tokens, by their own name, not by place in a list", () => {
    expect(key("Gold Card", "silver")).toBe("gold");
    expect(key("Delta SkyMiles", "silver")).toBe("delta");
    expect(key("Green Card", "silver")).toBe("green");
    expect(key("Hilton Honors", "silver")).toBe("extra");
  });
  it("a hand-chosen tier wins", () => {
    expect(key("Gold Card", "silver", { a1: "blue" })).toBe("blue");
  });
  it("every token the rule can name exists in both themes", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/src/index.css`, "utf8");
    for (const k of ["blue", "silver", "gold", "delta", "green", "extra"]) {
      const re = new RegExp(`--card-${k}:`, "g");
      expect((css.match(re) ?? []).length, `--card-${k} light and dark`).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("cards are told apart by name, never by last four alone", () => {
  it("two cards that share a last four keep different names", () => {
    const d = tellApart([
      { accountId: "x", name: "Gold", mask: "2044" },
      { accountId: "y", name: "Delta", mask: "2044" },
    ]);
    expect(d.get("x")).toBe("Gold");
    expect(d.get("y")).toBe("Delta");
  });
  it("two that read exactly alike get a number, in the order given", () => {
    const d = tellApart([
      { accountId: "x", name: "Gold", mask: "2044" },
      { accountId: "y", name: "Gold", mask: "2044" },
      { accountId: "z", name: "Gold", mask: "9015" },
    ]);
    expect([d.get("x"), d.get("y"), d.get("z")]).toEqual(["Gold", "Gold 2", "Gold"]);
  });
  it("the card tabs name four cards, two sharing a last four, each by name", () => {
    const cards = [
      { accountId: "a", brand: "blue", name: "Card A" },
      { accountId: "b", brand: "silver", name: "Card B" },
      { accountId: "c", brand: "silver", name: "Gold Card" },
      { accountId: "d", brand: "silver", name: "Delta SkyMiles" },
    ] as never;
    const items = [{ accounts: [{ accountId: "a", mask: "1007" }, { accountId: "b", mask: "2044" }, { accountId: "c", mask: "2044" }, { accountId: "d", mask: "9015" }] }];
    const tabs = amexCardTabs(cards, undefined, items);
    expect(tabs.map((t) => t.name)).toEqual(["Card A ••1007", "Card B ••2044", "Gold ••2044", "Delta ••9015"]);
    expect(new Set(tabs.map((t) => t.href)).size).toBe(4);
  });
});
