import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, cleanup, within, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getItBack, getItBackNone, getItBackRows } from "../../theme-guard/api/getItBack.mjs";

// (Get it back) The tab from a mocked client over an invented household at its biggest: four cards, twelve credits and six
// earn rows on one, long names, one card not linked.

let data: unknown;
let asked: unknown[] = [];
const rowKeys: string[] = [];
const create = vi.fn(async (_v: unknown) => ({ id: "m-new", ruleRef: "x", usedOn: "2026-11-10" }));
const remove = vi.fn(async (_v: unknown) => {});

vi.mock("@workspace/api-client-react/features", () => ({
  useGetGetItBack: (params: unknown) => {
    asked.push(params);
    return { data, isLoading: false, isError: false, isPlaceholderData: false, isFetching: false, refetch: () => {} };
  },
  getGetGetItBackQueryKey: (p?: unknown) => ["/api/cards/get-it-back", ...(p ? [p] : [])],
  getGetGetItBackRowsQueryKey: (p: unknown) => ["/api/cards/get-it-back/rows", p],
  getGetItBackRows: async (p: { key: string; year: number }) => {
    rowKeys.push(p.key);
    const out = getItBackRows(new URLSearchParams({ key: p.key, year: String(p.year) }));
    return p.key === "credit:ride:2026-03-01" ? { ...out, rows: [{ ...out.rows[0]!, id: "m-ride", kind: "mark" }] } : out;
  },
  useCreateGetItBackMark: () => ({ mutateAsync: create }),
  useDeleteGetItBackMark: () => ({ mutateAsync: remove }),
}));

import GetItBackPage from "./getItBack";
import { withMark } from "@/components/get-it-back/useMarks";

const render = () =>
  rtlRender(<GetItBackPage />, { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> });

beforeEach(() => {
  data = getItBack;
  asked = [];
  rowKeys.length = 0;
  create.mockClear();
  remove.mockClear();
  window.history.replaceState(null, "", "/amex/back");
});
afterEach(cleanup);

/** Click a figure and wait for its pop-up's rows. */
async function open(testId: string) {
  fireEvent.click(screen.getByTestId(testId));
  return screen.findByTestId("details-pieces", undefined, { timeout: 5000 });
}

describe("Get it back", () => {
  it("draws the calm empty page when no rules are loaded: no zeros", () => {
    data = getItBackNone;
    render();
    expect(screen.getByTestId("gib-empty").textContent).toContain("No card rules yet");
    expect(screen.queryByTestId("gib-band")).toBeNull();
    expect(screen.getByTestId("get-it-back-page").textContent).not.toContain("$0");
  });

  it("holds its frame while the answer is on its way", () => {
    data = undefined;
    render();
    for (const id of ["gib-band", "gib-donow", "gib-schedule", "gib-which", "gib-free"]) expect(screen.getByTestId(id)).toBeTruthy();
  });

  it("draws the biggest case: every section, every row", () => {
    render();
    const g = getItBack;
    for (const r of g.schedule) expect(screen.getByTestId(`gib-row-${r.ref}`)).toBeTruthy();
    expect(within(screen.getByTestId("gib-earn-table-a")).getAllByRole("row")).toHaveLength(7);
    expect(screen.getByTestId("gib-renewal-a").textContent).toContain("Keep");
    expect(screen.getByTestId("gib-renewal-b").textContent).toContain("Use the credits");
    expect(screen.getByTestId("gib-renewal-c").textContent).toContain("Ask for an offer, else downgrade");
    expect(screen.getByTestId("gib-renewal-c").textContent).toContain("21 days");
    expect(screen.getByTestId("gib-donow-dining").querySelector("[data-soon]")?.textContent).toBe("3 days");
    expect(screen.getByTestId("gib-donow-streaming").textContent).toContain("Enroll");
    expect(screen.getByTestId("gib-which-w-grocery").textContent).toContain("6%");
    expect(screen.getByTestId("gib-which-w-dining").textContent).toContain("4x");
    // A card that is not linked: said, and its figures blank, never zero.
    const d = screen.getByTestId("gib-card-d");
    expect(d.textContent).toContain("Not linked");
    expect(screen.getByTestId("gib-got-d").textContent).toContain("—");
    expect(d.textContent).not.toContain("$0.00");
  });

  it("each cell state has its class and says it", () => {
    render();
    const cells = Array.from(screen.getByTestId("gib-schedule").querySelectorAll<HTMLElement>("button[data-state]"));
    const seen = new Set(cells.map((c) => c.dataset["state"]));
    expect([...seen].sort()).toEqual(["coming", "missed", "not_linked", "open", "partial", "used"]);
    const word = { used: "Used", partial: "Part used", missed: "Missed", open: "Open", coming: "Coming", not_linked: "Not linked" } as const;
    for (const c of cells) {
      const state = c.dataset["state"] as keyof typeof word;
      expect(c.className).toContain(`gib-${state === "not_linked" ? "not-linked" : state}`);
      expect(c.getAttribute("aria-label")).toContain(`: ${word[state]}`);
    }
    // A half-year cell spans six months.
    expect((screen.getByTestId("gib-cell-hotel-2026-01-01") as HTMLElement).style.gridColumn).toBe("2 / span 6");
  });

  it("every figure is a button", () => {
    render();
    const ids = ["gib-hero", "gib-of-fees", "gib-meter", "gib-chip-fees", "gib-chip-credits", "gib-chip-cash", "gib-chip-left", "gib-chip-open",
      "gib-donow-dining", "gib-fee-a", "gib-got-a", "gib-net-a", "gib-spend-a", "gib-meter-a", "gib-renewal-a", "gib-which-w-other", "gib-uses-lounge"];
    for (const id of ids) expect(screen.getByTestId(id).tagName, id).toBe("BUTTON");
    // Every money figure in the cards and the band sits inside a button.
    for (const id of ["gib-band", "gib-card-a", "gib-card-d", "gib-which", "gib-donow"]) {
      const walker = document.createTreeWalker(screen.getByTestId(id), NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (/\$\d/.test(n.textContent ?? "")) expect(n.parentElement?.closest("button"), n.textContent ?? "").toBeTruthy();
      }
    }
  });

  it.each([
    ["gib-chip-credits", "summary:credits"],
    ["gib-chip-cash", "summary:cashBack"],
    ["gib-chip-left", "summary:leftOnTable"],
    ["gib-spend-a", "card:a:spend"],
    ["gib-donow-dining", "credit:dining:2026-11-01"],
    ["gib-cell-ride-2026-03-01", "credit:ride:2026-03-01"],
    ["gib-renewal-b", "renewal:b"],
    ["gib-which-w-dining", "earn:e-dining"],
  ])("%s opens the rows of %s", async (id, key) => {
    render();
    await open(id);
    expect(rowKeys).toContain(key);
  });

  it("earn rows open that earn rule's rows", async () => {
    render();
    fireEvent.click(within(screen.getByTestId("gib-earn-e-dining")).getAllByRole("button")[0]!);
    await screen.findByTestId("details-pieces");
    expect(rowKeys).toContain("earn:e-dining");
  });

  it.each([
    ["gib-chip-fees", "summary:fees"],
    ["gib-of-fees", "summary:fees"],
    ["gib-fee-a", "card:a:fees"],
  ])("%s opens the fee rows of %s", async (id, key) => {
    render();
    await open(id);
    expect(rowKeys).toContain(key);
  });

  it("a card's fee line says charged, coming, or no fee this year", () => {
    data = { ...getItBack, cards: getItBack.cards.map((c) => (c.key === "c" ? { ...c, fee: 0, feeDate: null } : c)) };
    render();
    expect(screen.getByTestId("gib-fee-a").querySelector("span")!.textContent).toBe("Fee $700 · posted Jan 15");
    expect(screen.getByTestId("gib-fee-b").querySelector("span")!.textContent).toBe("Fee $100 · posts Dec 5");
    expect(screen.getByTestId("gib-fee-c").querySelector("span")!.textContent).toBe("No fee this year");
    expect(screen.getByTestId("gib-fee-d").querySelector("span")!.textContent).toBe("No fee");
  });

  it("a fee never seen says so", () => {
    data = { ...getItBack, cards: getItBack.cards.map((c) => (c.key === "c" ? { ...c, fee: 0, feeDate: null, feeNotSeen: true } : c)) };
    render();
    expect(screen.getByTestId("gib-fee-c").querySelector("span")!.textContent).toBe("Fee not seen");
  });

  it("an estimated card shows no issuer chip or second count", () => {
    render();
    expect(screen.queryByTestId("gib-stated-a")).toBeNull();
    expect(screen.queryByTestId("gib-estimated-a")).toBeNull();
    expect(screen.getByTestId("gib-card-a").textContent).not.toContain("Issuer's figure");
  });

  it("a stated card shows the issuer's figure and H2's count, each opening its own rows", async () => {
    data = { ...getItBack, cards: getItBack.cards.map((c) => (c.key === "a" ? { ...c, cashBack: 321, stated: 321, statedAsOf: "2026-11-03", estimated: 123, cashBackSource: "stated" } : c)) };
    render();
    expect(screen.getByTestId("gib-stated-a").textContent).toContain("$321");
    expect(screen.getByTestId("gib-stated-a").textContent).toContain("Issuer's figure");
    expect(screen.getByTestId("gib-stated-a").textContent).toContain("as of Nov 3");
    expect(screen.getByTestId("gib-estimated-a").querySelector("span")!.textContent).toBe("H2's count $123");
    await open("gib-stated-a");
    expect(rowKeys).toContain("card:a:cashBack");
    cleanup();
    render();
    await open("gib-estimated-a");
    expect(rowKeys).toContain("card:a:estimated");
  });

  it("got back opens its two parts, and a part drills into the card's rows", async () => {
    render();
    await open("gib-got-b");
    fireEvent.click(screen.getByRole("button", { name: "Show the rows behind Credits" }));
    await waitFor(() => expect(rowKeys).toContain("card:b:credits"));
  });

  it("the tick marks a use dated today, and a mark can be taken back", () => {
    vi.useFakeTimers({ now: new Date("2026-11-10T16:00:00Z"), toFake: ["Date"] });
    try {
      render();
      fireEvent.click(screen.getByTestId("gib-tick-lounge"));
      expect(create).toHaveBeenCalledWith({ data: { ruleRef: "lounge", usedOn: "2026-11-10" } });
      fireEvent.click(screen.getByRole("button", { name: "Remove the use on Mar 14" }));
      expect(remove).toHaveBeenCalledWith({ id: "m-1" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("each Do now row has its own tick that marks the credit today", () => {
    vi.useFakeTimers({ now: new Date("2026-11-10T16:00:00Z"), toFake: ["Date"] });
    try {
      render();
      for (const d of getItBack.doNow) expect(screen.getByTestId(`gib-donow-tick-${d.ref}`).getAttribute("aria-label")).toBe(`Mark used: ${d.label}`);
      fireEvent.click(screen.getByTestId("gib-donow-tick-dining"));
      expect(create).toHaveBeenCalledWith({ data: { ruleRef: "dining", usedOn: "2026-11-10" } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("the optimistic mark takes the credit off Do now and reads its cell used", () => {
    const next = withMark(getItBack as never, "dining", "2026-11-10", "temp-1");
    expect(next.doNow.some((d) => d.ref === "dining")).toBe(false);
    const cell = next.schedule.find((r) => r.ref === "dining")!.cells.find((c) => c.periodStart === "2026-11-01")!;
    expect(cell.state).toBe("used");
    expect(cell.got).toBe(cell.amount);
    const due = getItBack.doNow.find((d) => d.ref === "dining")!;
    expect(next.summary.creditsAvailable).toBe(getItBack.summary.creditsAvailable - due.left);
  });

  it("a hand mark listed in a cell's pop-up can be removed there", async () => {
    render();
    await open("gib-cell-ride-2026-03-01");
    fireEvent.click(screen.getByRole("button", { name: /^Remove the mark on/ }));
    expect(remove).toHaveBeenCalledWith({ id: expect.any(String) });
  });

  it("a double tap stores one mark: the button is off while its request is out", () => {
    create.mockImplementationOnce(() => new Promise(() => {}));
    render();
    const tick = screen.getByTestId("gib-tick-lounge") as HTMLButtonElement;
    fireEvent.click(tick);
    fireEvent.click(tick);
    expect(create).toHaveBeenCalledTimes(1);
    expect(tick.disabled).toBe(true);
  });

  it("a perk cell lists its own period's marks and takes one away", async () => {
    render();
    await open("gib-cell-bag-2026-10-01");
    expect(screen.getByTestId("details-figure").textContent).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Remove the mark on Oct 2" }));
    expect(remove).toHaveBeenCalledWith({ id: "m-2" });
    await waitFor(() => expect(screen.getByTestId("details-figure").textContent).toBe("1"));
    expect(screen.queryByTestId("details-piece-m-2")).toBeNull();
  });

  it("a cut read says so once, and a renewal with no verdict shows no line", () => {
    data = { ...getItBack, rowsCut: true, cards: getItBack.cards.map((c) => (c.key === "b" ? { ...c, renewal: { ...c.renewal!, verdict: null } } : c)) };
    render();
    expect(screen.getByTestId("gib-rows-cut").textContent).toBe("Showing the most recent rows");
    expect(screen.queryByTestId("gib-renewal-b")).toBeNull();
    expect(screen.getByTestId("gib-renewal-a")).toBeTruthy();
  });

  it("three year chips, this year pressed", () => {
    render();
    for (const y of ["2025", "2026", "2027"]) expect(screen.getByRole("button", { name: y })).toBeTruthy();
    expect(screen.getByRole("button", { name: "2026" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a hand mark on an unlinked card shows in what it gave back; spend stays blank", () => {
    data = { ...getItBack, cards: getItBack.cards.map((c) => (c.key === "d" ? { ...c, credits: 10, back: 10, net: 10 } : c)) };
    render();
    expect(screen.getByTestId("gib-got-d").textContent).toContain("$10");
    expect(screen.getByTestId("gib-spend-d").textContent).toContain("—");
  });

  it("year chips change the query", () => {
    render();
    expect(asked.at(-1)).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "2027" }));
    expect(asked.at(-1)).toEqual({ year: 2027 });
    expect(window.location.search).toBe("?year=2027");
  });
});
