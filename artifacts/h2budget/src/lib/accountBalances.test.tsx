// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { AccountEntry } from "@/pages/next/accounts/entries";

const h = vi.hoisted(() => ({
  debts: undefined as unknown,
  bank: null as unknown,
}));

vi.mock("@workspace/api-client-react", () => ({
  useListDebts: () => ({ data: h.debts, isError: false, refetch: () => {} }),
  useListPlaidLiabilityAccounts: () => ({ data: [], isError: false }),
  getListPlaidLiabilityAccountsQueryKey: () => ["liab"],
}));
vi.mock("@/hooks/useBankBalanceView", () => ({
  useBankBalanceView: () => ({ view: h.bank, state: h.bank ? "ready" : "loading", refetch: () => {} }),
}));

import { useAccountBalances } from "./accountBalances";

const entry = (over: Partial<AccountEntry> & { rowId: string; kind: string; isCard?: boolean }): AccountEntry =>
  ({
    plaidAccountId: `ext-${over.rowId}`,
    rowId: over.rowId,
    itemId: "i1",
    identity: { kind: over.kind, isCard: !!over.isCard, mask4: "1234", label: over.rowId },
    state: "synced",
    lastSyncedAt: null,
    dataThrough: null,
    snapshot: over.snapshot ?? null,
  }) as unknown as AccountEntry;

describe("useAccountBalances — the one rule for a tile's figure (Register and Accounts)", () => {
  it("until the bank answers, no depository figure is drawn (a dash, never a zero)", () => {
    h.debts = [];
    h.bank = null;
    const { result } = renderHook(() => useAccountBalances([entry({ rowId: "chk", kind: "checking" })]));
    expect(result.current.balances["chk"]!.figure).toBeNull();
  });

  it("another depository account shows its own last reading, never rolled forward", () => {
    h.debts = [];
    h.bank = { account: { id: "other", accountId: "x", mask: "9999" }, balance: "100.00", snapshot: null };
    const sav = entry({ rowId: "sav", kind: "savings", snapshot: { balance: "250.50", at: "2026-12-01T00:00:00Z", source: "plaid" } });
    const { result } = renderHook(() => useAccountBalances([sav]));
    expect(result.current.balances["sav"]!.figure).toBe("$250.50");
    expect(result.current.balances["sav"]!.label).toBe("Snapshot");
  });

  it("a card is read through the card model; with no debt it shows no invented owed figure", () => {
    h.debts = [];
    h.bank = null;
    const card = entry({ rowId: "card", kind: "credit", isCard: true });
    const { result } = renderHook(() => useAccountBalances([card]));
    expect(result.current.balances["card"]!.figure).toBeNull();
    expect(result.current.bankFor(card)).toBeNull();
  });
});
