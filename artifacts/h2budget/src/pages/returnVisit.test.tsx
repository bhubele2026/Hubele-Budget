import React, { Suspense } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHouseholdApi, type FakeChecking, type FakeHouseholdApi } from "./__test-helpers__/fakeHouseholdApi";
import { resetDataAsOf } from "@/lib/dataAsOf";
import { PERSIST_KEY, restoreQueries, trackFetched } from "@/lib/queryPersist";
import { persistQueries } from "@/lib/queryPersistSave";

/**
 * ⭐ (PERF) A RETURN VISIT PAINTS REAL CONTENT AT ONCE, with no skeleton, while every request is still on its way.
 *
 * Visit one runs against a fake household (the page's real hooks, answered at the fetch level) and the answers are kept
 * on the device. Visit two is a new tab: an empty query cache, the device's copy put back, and a network that NEVER
 * answers (the slow API). The page must show its real figure and not one skeleton.
 * All names and figures are made up.
 */

vi.mock("recharts", () => import("@/test-recharts-stub"));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/useReviewInboxCount", () => ({ useReviewInboxCount: () => 0, useReviewInboxSplit: () => null }));
vi.mock("@/hooks/use-bulk-recategorize-prompt", () => ({
  useBulkRecategorizePrompt: () => ({ offerBulkRecategorize: vi.fn(), previewDialog: null }),
}));
vi.mock("@/lib/useRuleActionUndo", () => ({ useRuleActionUndo: () => vi.fn() }));
vi.mock("@/components/plaid-reauth-banner", async (orig) => ({ ...(await orig<object>()), PlaidReauthBanner: () => null, PlaidReauthBannerView: () => null }));
vi.mock("@/components/sync-button", () => ({ SyncButton: () => null }));
vi.mock("@/components/plaid-link-button", () => ({ PlaidLinkButton: () => null }));
vi.mock("@/components/post-link-progress", () => ({ PostLinkProgressBanner: () => null }));
vi.mock("@/components/account-page/balance-trend-chart", () => ({ BalanceTrendChart: () => null }));
vi.mock("@/components/merchant-rename-popover", () => ({ MerchantRenamePopover: () => null }));
vi.mock("@/components/category-picker", () => ({ CategoryPicker: () => null, defaultRememberPattern: (s: string) => s }));
vi.mock("@/components/matched-rule-chip", () => ({ MatchedRuleChip: () => null }));
vi.mock("@/components/add-card-to-avalanche", () => ({ AddToAvalanche: () => null }));
vi.mock("@/pages/banking/ProposedFixes", () => ({ ProposedFixes: () => null }));
vi.mock("@/components/avalanche-schedule-card", () => ({ AvalancheScheduleCard: () => null }));

import ForecastPage from "./forecast";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver ?? ResizeObserverStub;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function () {};

vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-10-15T14:00:00.000Z"));
afterAll(() => vi.useRealTimers());

const LOW: FakeChecking = {
  reading: { balance: "120.00", at: "2026-10-15T12:02:00.000Z", source: "plaid" },
  today: "84.50",
  cashBuffer: "500.00",
  lowPoint: { value: "-40.00", date: "2026-10-22" },
};
let api: FakeHouseholdApi;
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

function at(qc: QueryClient, path: string, el: React.ReactElement) {
  window.history.replaceState(null, "", path);
  const { hook } = memoryLocation({ path });
  return render(
    <QueryClientProvider client={qc}>
      <Router hook={hook}>
        <Suspense fallback={null}>{el}</Suspense>
      </Router>
    </QueryClientProvider>,
  );
}
const skeletons = (root: HTMLElement) => [...root.querySelectorAll(".skeleton, .skeleton-hero, [data-testid=page-skeleton], .animate-pulse")];

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  resetDataAsOf();
  api = createFakeHouseholdApi({
    today: "2026-10-15",
    items: [{ id: "item-bank", institutionName: "Sample Bank", institutionSlug: "chase" }],
    accounts: [{ key: "chk", id: "r-chk", accountId: "ext-chk", item: "item-bank", name: "Everyday Checking", mask: "0001", type: "depository", subtype: "checking" }],
    rows: [],
    snapshotAccount: "chk",
    checking: LOW,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a return visit to the Forecast", () => {
  it("shows the real low point and not one skeleton on the first frame, though no request has answered", async () => {
    // Visit one: answered by the fake household, kept on the device.
    vi.resetModules();
    vi.stubGlobal("fetch", api.fetch);
    const qc1 = newClient();
    trackFetched(qc1);
    const view = at(qc1, "/forecast?horizon=90", <ForecastPage screen />);
    await waitFor(() => expect(screen.getByTestId("forecast-lowest").textContent).toContain("−$40"), { timeout: 4000 });
    localStorage.setItem("h2:auth-user", "user_a");
    const stop = persistQueries(qc1, "user_a");
    localStorage.setItem("h2:auth-user", "user_a");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    stop();
    view.unmount();
    expect(localStorage.getItem(PERSIST_KEY)).not.toBeNull();
    qc1.clear();

    // Visit two: a new tab, the slow API (nothing answers), the device's copy put back.
    const hang = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", hang);
    const qc2 = newClient();
    trackFetched(qc2);
    expect(restoreQueries(qc2, { userId: "user_a" })).toBeGreaterThan(2);
    const { container } = at(qc2, "/forecast?horizon=90", <ForecastPage screen />);
    // The very first commit.
    expect(screen.getByTestId("forecast-lowest").textContent).toContain("−$40");
    expect(skeletons(container)).toEqual([]);
    // ... and it asked again in the background (restored answers are stale), without taking the figure away.
    await act(async () => {});
    expect(hang).toHaveBeenCalled();
    expect(screen.getByTestId("forecast-lowest").textContent).toContain("−$40");
    expect(skeletons(container)).toEqual([]);
  });

  it("a first-ever visit (nothing kept) is the normal load: its skeleton, then the figure", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const qc = newClient();
    expect(restoreQueries(qc, { userId: "user_a" })).toBe(0);
    const { container } = at(qc, "/forecast?horizon=90", <ForecastPage screen />);
    await act(async () => {});
    expect(screen.queryByTestId("forecast-lowest")?.textContent ?? "").not.toContain("−$40");
    expect(skeletons(container).length).toBeGreaterThan(0);
  });
});
