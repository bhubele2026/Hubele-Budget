import { describe, it, expect } from "vitest";
import { EMPTY_NAME, NAME_MAX, looksLikeContact, smsFreeText, smsName, smsSummary } from "../lib/sms/sanitize";
import { alertLine, composeText } from "../lib/watch/words";

// (Watch) The one sanitizer for everything composed into a text. All names, numbers and links here are made up.

describe("smsName: merchant, store, debt and category names", () => {
  it("folds to ASCII and keeps ordinary names", () => {
    expect(smsName("Caf\u00e9 \u00d8rsted & Son")).toBe("Cafe Orsted & Son");
    expect(smsName("Z\u00fcrich Gro\u00dfmarkt")).toBe("Zurich Grossmarkt");
    expect(smsName("Dining")).toBe("Dining");
    expect(smsName("Joe's Pizza")).toBe("Joe's Pizza");
    expect(smsName("U.S. Bank")).toBe("U.S. Bank");
  });

  it("strips control, bidi and zero-width characters", () => {
    expect(smsName("Pi\u200Bzza\u202E Place\u0007\n")).toBe("Pizza Place");
    expect(smsName("\u2066Corner\u2069 Store")).toBe("Corner Store");
  });

  it("drops anything that looks like a link, an email or a phone number", () => {
    expect(smsName("Pay now http://pay.example/x Shop")).toBe("Pay now Shop");
    expect(smsName("Shop www.example.com deals")).toBe("Shop deals");
    expect(smsName("Deals at example.com")).toBe("Deals at");
    expect(smsName("mail me@example.com Market")).toBe("mail Market");
    expect(smsName("Call 5555550100 Market")).toBe("Call Market");
    expect(smsName("Call (555) 555-0100 Market")).toBe("Call Market");
    expect(smsName("Call +1 555 555 0100 today")).toBe("Call today");
  });

  it("caps at 30 characters and never ends on a space", () => {
    const out = smsName("A very long store name that goes on and on and on");
    expect(out.length).toBeLessThanOrEqual(NAME_MAX);
    expect(out).toBe(out.trim());
  });

  it("an empty result becomes 'a store'", () => {
    for (const v of ["", "   ", "https://example.com", "me@example.com", "5555550100", "\u200B\u200B", "\u{1F600}", null, undefined, 4]) {
      expect(smsName(v as never)).toBe(EMPTY_NAME);
    }
    expect(EMPTY_NAME).toBe("a store");
  });
});

describe("smsFreeText: greeting and sender name", () => {
  it("keeps letters and emoji, including the joiner", () => {
    expect(smsFreeText("Morning, team \u{1F4AA}\u{1F3FD}")).toBe("Morning, team \u{1F4AA}\u{1F3FD}");
    expect(smsFreeText("Cr\u00e8me de la cr\u00e8me")).toBe("Cr\u00e8me de la cr\u00e8me");
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(smsFreeText(`Hi ${family}`)).toBe(`Hi ${family}`);
  });

  it("strips control characters and bidi or zero-width format characters (not the joiner)", () => {
    expect(smsFreeText("Hi\u202E there\u200B!\u0000\u2066x\u2069\uFEFF")).toBe("Hi there!x");
    expect(smsFreeText("line one\r\nline two")).toBe("line one line two");
  });

  it("strips a link, an email or a phone-like token at send", () => {
    expect(smsFreeText("Hi https://x.example now")).toBe("Hi now");
    expect(smsFreeText("Hi me@example.com")).toBe("Hi");
    expect(smsFreeText("Hi 555-555-0100 ok")).toBe("Hi ok");
  });

  it("is applied to the greeting and the sender name when a text is composed", () => {
    const text = composeText({ greeting: "Hi www.example.com there\u202E", lines: ["x"], senderName: "Al\u200Bex a@b.example" });
    expect(text).toBe("Hi there\nx\nH2, for Alex");
  });
});

describe("looksLikeContact: what a save refuses", () => {
  it("flags links, emails and phone-like runs, not plain words", () => {
    for (const bad of ["http://a.example", "https://a.example/x", "www.example.com", "a@b.example", "@bob", "see example.com", "555-555-0100", "(555) 555 0100", "+15555550100", "5555550100"]) {
      expect(looksLikeContact(bad), bad).toBe(true);
    }
    for (const ok of ["Morning, team", "Hey you \u{1F4AA}", "Dr. Smith", "U.S. Bank", "Call at 9", "Room 12 and 34"]) {
      expect(looksLikeContact(ok), ok).toBe(false);
    }
  });
});

describe("what a text says about a merchant or a finding's own summary", () => {
  it("runs a finding's merchant and name through smsName", () => {
    const line = alertLine({ kind: "new_subscription", payload: { summary: "s", facts: { merchant: "Stream www.example.com 5555550100", amount: 15, date: "2026-12-03" } } });
    expect(line).toContain("Stream");
    expect(line).not.toMatch(/example|5555550100/);
  });

  it("runs the fallback summary through the same cleaning", () => {
    const line = alertLine({ kind: "no_such_kind", payload: { summary: "Look at https://x.example now \u202E ok" } });
    expect(line).toBe("Look at now ok");
    expect(smsSummary("a".repeat(300)).length).toBe(160);
  });

  it("generated wording never uses the ellipsis character", () => {
    const kinds = ["bill_late", "bill_increase", "category_acceleration", "weekly_line", "weekly_total", "monthly_line", "goal_behind", "debt_pace", "big_charge", "bank_stale", "card_creep", "no_such_kind"];
    for (const kind of kinds) {
      for (const tone of ["blunt", "snarky", "plain"] as const) {
        expect(alertLine({ kind, payload: { summary: "A summary\u2026 that trails\u2026", facts: {} } }, { tone })).not.toContain("\u2026");
      }
    }
    expect(smsName("a\u2026b")).not.toContain("\u2026");
  });
});

describe("a domain written to slip past the filter", () => {
  it("is dropped from a name", () => {
    for (const n of ["example .com", "example dot com", "example[.]com", "example (dot) com", "EXAMPLE . NET"]) {
      expect(smsName(n), n).toBe(EMPTY_NAME);
    }
    expect(smsName("Pay at example dot com today")).toBe("Pay at today");
  });
  it("is refused in typed text, full-width forms included", () => {
    for (const s of ["see example dot com", "example[.]com", "example .com", "\uFF57\uFF57\uFF57\uFF0E\uFF45\uFF58\uFF41\uFF4D\uFF50\uFF4C\uFF45\uFF0E\uFF43\uFF4F\uFF4D", "exam\u200Bple.com"]) {
      expect(looksLikeContact(s), s).toBe(true);
    }
  });
  it("does not take an ordinary sentence for a link", () => {
    for (const s of ["You got this. Go get it.", "Do not shop. Shop less.", "No. 1 on the list", "Morning, team \u{1F485}", "Mr. and Mrs.", "Top 10 this week", "2026 is the year"]) {
      expect(looksLikeContact(s), s).toBe(false);
    }
  });
});

