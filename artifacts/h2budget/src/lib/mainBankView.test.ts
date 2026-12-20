import { describe, expect, it } from "vitest";
import { mainBankChoices, needsPick, accountLabel, snapshotMainBankId } from "./mainBankView";

const acct = (id: string, name: string, mask: string, isMain = false) => ({ id, accountId: `ext-${id}`, name, mask, subtype: "checking", institutionName: "Test Bank", isMain });

describe("the main bank's choices", () => {
  it("lists every account as name and masked digits, and exactly one is on", () => {
    const c = mainBankChoices({ state: "ok", mainBankId: "b", accounts: [acct("a", "Everyday Checking", "1111"), acct("b", "Issuer Checking", "3301", true)] });
    expect(c.map((x) => x.label)).toEqual(["Everyday Checking ••1111", "Issuer Checking ••3301"]);
    expect(c.filter((x) => x.on).map((x) => x.id)).toEqual(["b"]);
  });
  it("none is on when the server says none is chosen", () => {
    const c = mainBankChoices({ state: "pick", mainBankId: null, accounts: [acct("a", "One", "1111"), acct("b", "Two", "2222")] });
    expect(c.some((x) => x.on)).toBe(false);
    expect(needsPick({ state: "pick", mainBankId: null, accounts: [] })).toBe(true);
  });
  it("never more than one is on, whatever the answer carries", () => {
    const c = mainBankChoices({ state: "ok", mainBankId: "a", accounts: [acct("a", "One", "1111", true), acct("a", "One again", "1111", true)] });
    expect(c.filter((x) => x.on)).toHaveLength(1);
  });
  it("nothing without an answer; a missing name reads Account", () => {
    expect(mainBankChoices(undefined)).toEqual([]);
    expect(needsPick(undefined)).toBe(false);
    expect(accountLabel({ name: null, mask: "0042" })).toBe("Account ••0042");
  });
});

describe("the Forecast's Main bank picker", () => {
  const checking = [{ id: "row-a", accountId: "ext-a" }, { id: "row-b", accountId: "ext-b" }];
  it("shows the checking account the snapshot names", () => {
    expect(snapshotMainBankId(checking, "ext-b")).toBe("row-b");
  });
  it("shows none (so it asks) when no snapshot names one", () => {
    expect(snapshotMainBankId(checking, null)).toBe("");
    expect(snapshotMainBankId(checking, "ext-zzz")).toBe("");
    expect(snapshotMainBankId(undefined, "ext-a")).toBe("");
  });
});
