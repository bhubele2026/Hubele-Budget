import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import React from "react";
import { COLLAPSED_ROWS, canNeverFlag, errorWords, visibleRows, whoWords } from "./brainView";

// (Watch W6) The Brain section from mocked hooks. Invented household "Cedar Hollow". What a member typed is only ever
// a text node: a statement full of markup shows as the characters, and nothing in it becomes an element.

const h = vi.hoisted(() => ({
  owner: true as boolean | "unknown",
  brain: undefined as unknown,
  loading: false,
  error: false,
  taught: [] as Array<{ data: Record<string, unknown> }>,
  patched: [] as Array<{ id: string; data: Record<string, unknown> }>,
  deleted: [] as string[],
  wrong: [] as string[],
  learned: 0,
  cache: [] as Array<{ staleTime?: number; gcTime?: number } | undefined>,
  learnedData: undefined as unknown,
  fixesData: undefined as unknown,
  forgot: [] as string[],
}));

vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: () => undefined }) }));

vi.mock("@/hooks/useOwner", () => ({ useOwner: () => h.owner }));
vi.mock("@workspace/api-client-react/features", () => ({
  useGetWatchBrain: (opts?: { query?: { staleTime?: number; gcTime?: number } }) => {
    h.cache.push(opts?.query);
    return { data: h.brain, isLoading: h.loading, isError: h.error };
  },
  useTeachBrainFact: () => ({ mutate: (v: { data: Record<string, unknown> }, o?: { onSuccess?: () => void }) => { h.taught.push(v); o?.onSuccess?.(); }, isPending: false, isError: false, error: null }),
  usePatchBrainFact: () => ({ mutate: (v: { id: string; data: Record<string, unknown> }, o?: { onSuccess?: () => void }) => { h.patched.push(v); o?.onSuccess?.(); }, isPending: false, isError: false, error: null }),
  useDeleteBrainFact: () => ({ mutate: (v: { id: string }) => h.deleted.push(v.id), isPending: false, isError: false, error: null }),
  useMarkBrainFactWrong: () => ({ mutate: (v: { id: string }) => h.wrong.push(v.id), isPending: false, isError: false, error: null }),
  getGetWatchLearnedQueryKey: () => ["/api/watch/learned"],
  getGetWatchFixesQueryKey: () => ["/api/watch/fixes"],
  useGetWatchLearned: () => ({ data: h.learnedData, isLoading: false, isError: false }),
  useGetWatchFixes: () => ({ data: h.fixesData, isLoading: false, isError: false }),
  useForgetWatchExpected: () => ({ mutate: (v: { id: string }) => h.forgot.push(v.id), isPending: false }),
  useLearnBrainNow: () => ({ mutate: () => (h.learned += 1), isPending: false, isError: false }),
}));
vi.mock("@workspace/api-client-react", () => ({
  useListCategories: () => ({ data: [{ id: "cat-1", name: "Groceries", kind: "expense" }, { id: "cat-2", name: "Paycheck", kind: "income" }] }),
  useGetBillsSummary: () => ({ data: { bills: [{ item: { id: "bill-1", name: "Cedar Water", active: "true" } }] } }),
  useListDebts: () => ({ data: [{ id: "debt-1", name: "Harbor Card", status: "active" }] }),
}));

import Brain from "./Brain";

const fact = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  origin: "learned",
  topic: "spending",
  statement: `Fact ${id}.`,
  pinned: false,
  authorName: null,
  since: "2026-12-05T08:00:00.000Z",
  updatedAt: "2026-12-05T08:00:00.000Z",
  previous: null,
  about: null,
  neverFlag: false,
  ...over,
});

const brain = (topics: Array<{ topic: string; facts: unknown[] }>, over: Record<string, unknown> = {}) => ({
  topics,
  total: topics.reduce((n, t) => n + t.facts.length, 0),
  lastLearnedAt: "2026-12-19T09:00:00.000Z",
  ...over,
});

beforeEach(() => {
  h.owner = true;
  h.learnedData = { counts: { merchants: 14, categories: 9, lines: 0, repeatMerchants: 0, yearly: 0 }, computedAt: "2026-12-19T09:00:00.000Z", weeksCovered: 12, loweredKinds: [], expected: [] };
  h.fixesData = { debtFreeMonth: null, skipped: "no debt is in the plan", fixes: [] };
  h.forgot = [];
  h.loading = false;
  h.error = false;
  h.taught = [];
  h.patched = [];
  h.deleted = [];
  h.wrong = [];
  h.learned = 0;
  h.cache = [];
  h.brain = brain([{ topic: "spending", facts: [fact("a", { statement: "Groceries usually runs $185 a week; over in 2 of the last 8 weeks." })] }]);
});
afterEach(cleanup);

const openTopic = (topic: string) => fireEvent.click(screen.getByTestId(`brain-topic-toggle-${topic}`));

describe("Brain: one short section, folded by topic", () => {
  afterEach(cleanup);
  it("each topic is ONE collapsed row with its name and count; nothing is removed, only folded", () => {
    h.brain = brain([
      { topic: "debts", facts: [fact("d1", { topic: "debts" }), fact("d2", { topic: "debts" })] },
      { topic: "people", facts: [fact("p1", { topic: "people", statement: "Two of you." })] },
      { topic: "savings", facts: [fact("s1", { topic: "savings" })] },
    ]);
    render(<Brain />);
    const rows = screen.getAllByRole("button").filter((b) => b.getAttribute("data-testid")?.startsWith("brain-topic-toggle-"));
    // The page's order, whatever order the server sent.
    expect(rows.map((b) => b.textContent)).toEqual(["People1", "Debts2", "Savings and cash1"]);
    for (const b of rows) expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("brain-fact-p1")).toBeNull();
    expect(screen.getByTestId("brain-topic-count-debts").textContent).toBe("2");
    // Opening is a real button press (Enter and Space press a button): the rows appear, aria-expanded flips, and it folds again.
    const people = screen.getByTestId("brain-topic-toggle-people");
    fireEvent.click(people);
    expect(people.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("brain-statement-p1").textContent).toBe("Two of you.");
    expect(screen.getByTestId("brain-topic-toggle-debts").getAttribute("aria-expanded")).toBe("false");
    expect(people.tagName).toBe("BUTTON");
  });

  it("order on the page: Best cut open first, then the folded topics, then Rules and decisions open, then Tell H2", () => {
    h.fixesData = { debtFreeMonth: "2028-01", skipped: null, fixes: [{ id: "x", kind: "repeat_charge", name: "Cedar Streaming", monthly: 20, daysSooner: 12, getsOutOfDebt: false, interestSaved: 5, debtFreeMonth: "2027-12" }] };
    h.brain = brain([
      { topic: "spending", facts: [fact("a"), fact("n", { topic: "spending", neverFlag: true, origin: "taught", statement: "Never flag the vet." })] },
    ]);
    render(<Brain />);
    const order = ["watch-learned-fixes", "brain-topics", "brain-rules", "brain-tell"].map((id) => screen.getByTestId(id));
    for (let i = 1; i < order.length; i++) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("brain-statement-n").textContent).toBe("Never flag the vet."); // the rules stay open
    expect(screen.getByText("Cedar Streaming")).toBeTruthy(); // Best cut stays open
  });
});

describe("Brain: one section for what H2 learned, the rules and the best cut", () => {
  afterEach(cleanup);
  it("carries the learning stats as one line with the updated date, and no counters", () => {
    h.brain = brain([{ topic: "spending", facts: [fact("a")] }]);
    render(<Brain />);
    expect(screen.getByTestId("brain-learned-line").textContent).toMatch(/^Learned from 12 weeks: 14 stores, 9 categories · Updated /);
    expect(screen.queryByTestId("learned-stores")).toBeNull();
  });

  it("Best cut renders only with a row", () => {
    h.brain = brain([{ topic: "spending", facts: [fact("a")] }]);
    const { unmount } = render(<Brain />);
    expect(screen.queryByTestId("watch-learned-fixes")).toBeNull();
    unmount();
    h.fixesData = { debtFreeMonth: "2029-04", skipped: null, fixes: [{ id: "f1", kind: "repeat_charge", name: "Harbor Gas", monthly: 277, daysSooner: 122, getsOutOfDebt: false, interestSaved: 1, debtFreeMonth: "2028-12" }] };
    render(<Brain />);
    expect(screen.getByTestId("watch-learned-fixes").textContent).toContain("Harbor Gas");
  });

  it("one list, Rules and decisions: an answered Expected rule and a never-flag note, each with its own control, and neither again under a topic", () => {
    h.learnedData = { ...(h.learnedData as object), expected: [{ id: "r1", kind: "big_charge", line: "A big charge: Cedar Pharmacy, about $75 is expected.", createdAt: "2026-12-16T12:00:00.000Z" }] };
    h.brain = brain([
      { topic: "spending", facts: [fact("a")] },
      { topic: "stores", facts: [fact("n1", { origin: "decision", topic: "stores", statement: "The hardware store is routine.", neverFlag: true, authorName: "Sam" })] },
    ]);
    render(<Brain />);
    const rules = screen.getByTestId("brain-rules");
    expect(within(rules).getByText("A big charge: Cedar Pharmacy, about $75 is expected.")).toBeTruthy();
    expect(rules.textContent).toContain("You answered Expected");
    expect(rules.textContent).toContain("Added by Sam");
    fireEvent.click(within(rules).getByRole("button", { name: "Forget" }));
    expect(h.forgot).toEqual(["r1"]);
    fireEvent.click(within(rules).getByTestId("brain-delete-n1"));
    expect(h.deleted).toEqual(["n1"]);
    expect(screen.getAllByText("The hardware store is routine.")).toHaveLength(1);
    expect(screen.queryByTestId("brain-topic-stores")).toBeNull(); // its only fact is in the rules list
  });

  it("no rules block without a rule", () => {
    h.brain = brain([{ topic: "spending", facts: [fact("a")] }]);
    render(<Brain />);
    expect(screen.queryByTestId("brain-rules")).toBeNull();
  });
});

describe("Brain", () => {
  it("reads with an explicit staleTime and gcTime", () => {
    render(<Brain />);
    expect(h.cache[0]?.staleTime).toBeGreaterThan(0);
    expect(h.cache[0]?.gcTime).toBeGreaterThan(0);
  });

  it("shows a learned fact with its sentence and 'Since <date>', and a quiet Wrong", () => {
    render(<Brain />);
    openTopic("spending");
    expect(screen.getByTestId("brain-statement-a").textContent).toBe("Groceries usually runs $185 a week; over in 2 of the last 8 weeks.");
    expect(screen.getByTestId("brain-since-a").textContent).toBe("Since Dec 5");
    fireEvent.click(screen.getByTestId("brain-wrong-a"));
    expect(h.wrong).toEqual(["a"]);
    expect(screen.queryByTestId("brain-edit-open-a")).toBeNull();
    expect(screen.queryByTestId("brain-delete-a")).toBeNull();
  });

  it("a learned fact that changed says what it was, and until when", () => {
    h.brain = brain([{ topic: "debts", facts: [fact("d", { topic: "debts", statement: "2 debts, $9,240 owed.", previous: { statement: "2 debts, $8,100 owed.", until: "2026-11-30T12:00:00.000Z" } })] }]);
    render(<Brain />);
    openTopic("debts");
    expect(screen.getByTestId("brain-was-d").textContent).toBe("was: 2 debts, $8,100 owed. until Nov 30");
  });

  it("taught facts show who added them and when, with Edit and Delete; pinning is for every fact", () => {
    h.brain = brain([{ topic: "rules", facts: [fact("t", { origin: "taught", topic: "rules", statement: "We skip the vet in budgets.", authorName: "Avery", since: "2026-12-10T12:00:00.000Z" })] }]);
    render(<Brain />);
    expect(screen.getByTestId("brain-by-t").textContent).toBe("Added by Avery · Dec 10");
    fireEvent.click(screen.getByTestId("brain-pin-t"));
    expect(h.patched[0]).toEqual({ id: "t", data: { pinned: true } });
    fireEvent.click(screen.getByTestId("brain-edit-open-t"));
    fireEvent.change(screen.getByTestId("brain-edit-t"), { target: { value: "New words" } });
    fireEvent.click(screen.getByTestId("brain-edit-save-t"));
    expect(h.patched[1]).toEqual({ id: "t", data: { statement: "New words" } });
    fireEvent.click(screen.getByTestId("brain-delete-t"));
    expect(h.deleted).toEqual(["t"]);
  });

  it("a name that could not be read says 'a member'", () => {
    h.brain = brain([{ topic: "rules", facts: [fact("t", { origin: "taught", authorName: null })] }]);
    render(<Brain />);
    expect(screen.getByTestId("brain-by-t").textContent).toContain("Added by a member");
  });

  it("⭐ a taught statement with markup renders as plain text, never as an element", () => {
    const evil = `<img src=x onerror="alert(1)"> <b>bold</b> <script>window.pwned=1</script>`;
    h.brain = brain([{ topic: "rules", facts: [fact("m", { origin: "decision", pinned: true, topic: "rules", statement: evil })] }]);
    const { container } = render(<Brain />);
    const el = screen.getByTestId("brain-statement-m");
    expect(el.textContent).toBe(evil);
    expect(el.children).toHaveLength(0);
    expect(container.querySelector("img, script, b")).toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it("decisions and pinned facts carry a mark; a topic collapses to its first eight with 'Show all'", () => {
    const many = Array.from({ length: 11 }, (_, i) => fact(`f${i}`, { statement: `Line ${i}.` }));
    h.brain = brain([{ topic: "spending", facts: [fact("dec", { origin: "decision", pinned: true, statement: "Decide." }), ...many] }]);
    render(<Brain />);
    const topic = screen.getByTestId("brain-topic-spending");
    openTopic("spending");
    expect(within(topic).getAllByRole("listitem")).toHaveLength(COLLAPSED_ROWS);
    expect(within(screen.getByTestId("brain-fact-dec")).getByText("Decision")).toBeTruthy();
    fireEvent.click(screen.getByTestId("brain-showall-spending"));
    expect(within(topic).getAllByRole("listitem")).toHaveLength(12);
    expect(screen.queryByTestId("brain-showall-spending")).toBeNull();
  });

  it("the empty state says so, and only the owner may Learn now", () => {
    h.brain = brain([], { total: 0, lastLearnedAt: null });
    const { unmount } = render(<Brain />);
    expect(screen.getByTestId("brain-empty").textContent).toContain("H2 learns your household every night. Nothing learned yet.");
    fireEvent.click(screen.getByTestId("brain-learn-now"));
    expect(h.learned).toBe(1);
    unmount();
    h.owner = false;
    render(<Brain />);
    expect(screen.getByTestId("brain-empty")).toBeTruthy();
    expect(screen.queryByTestId("brain-learn-now")).toBeNull();
  });

  it("Tell H2: a plain note, a decision about a store that is never flagged, and a category from the page's own list", () => {
    render(<Brain />);
    const save = screen.getByTestId("brain-save") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("brain-text"), { target: { value: "Rent is due on the 1st." } });
    fireEvent.click(save);
    expect(h.taught[0]).toEqual({ data: { statement: "Rent is due on the 1st.", kind: "taught" } });
    expect((screen.getByTestId("brain-text") as HTMLInputElement).value).toBe("");

    fireEvent.change(screen.getByTestId("brain-text"), { target: { value: "Hardware runs are routine." } });
    expect((screen.getByTestId("brain-never") as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("brain-about"), { target: { value: "store" } });
    expect((screen.getByTestId("brain-save") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("brain-about-store"), { target: { value: "Cedar Hardware" } });
    fireEvent.click(screen.getByTestId("brain-never"));
    fireEvent.click(screen.getByTestId("brain-decision"));
    fireEvent.click(screen.getByTestId("brain-save"));
    expect(h.taught[1]).toEqual({ data: { statement: "Hardware runs are routine.", kind: "decision", about: { type: "store", key: "Cedar Hardware", label: "Cedar Hardware" }, neverFlag: true } });

    fireEvent.change(screen.getByTestId("brain-text"), { target: { value: "Groceries are fine." } });
    fireEvent.change(screen.getByTestId("brain-about"), { target: { value: "category" } });
    const pick = screen.getByTestId("brain-about-category");
    expect(within(pick).queryByText("Paycheck")).toBeNull();
    fireEvent.change(pick, { target: { value: "cat-1" } });
    fireEvent.click(screen.getByTestId("brain-save"));
    expect(h.taught[2]).toEqual({ data: { statement: "Groceries are fine.", kind: "taught", about: { type: "category", key: "cat-1", label: "Groceries" } } });
  });

  it("a bill and a debt are picked from their own lists, and cannot be never-flagged", () => {
    render(<Brain />);
    fireEvent.change(screen.getByTestId("brain-text"), { target: { value: "Autopay." } });
    fireEvent.change(screen.getByTestId("brain-about"), { target: { value: "bill" } });
    fireEvent.change(screen.getByTestId("brain-about-bill"), { target: { value: "bill-1" } });
    expect((screen.getByTestId("brain-never") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("brain-save"));
    expect(h.taught[0]).toEqual({ data: { statement: "Autopay.", kind: "taught", about: { type: "bill", key: "bill-1", label: "Cedar Water" } } });
    fireEvent.change(screen.getByTestId("brain-text"), { target: { value: "Paid first." } });
    fireEvent.change(screen.getByTestId("brain-about"), { target: { value: "debt" } });
    fireEvent.change(screen.getByTestId("brain-about-debt"), { target: { value: "debt-1" } });
    fireEvent.click(screen.getByTestId("brain-save"));
    expect(h.taught[1]).toEqual({ data: { statement: "Paid first.", kind: "taught", about: { type: "debt", key: "debt-1", label: "Harbor Card" } } });
  });

  it("loading and failing say so in a few plain words", () => {
    h.brain = undefined;
    h.loading = true;
    const { unmount } = render(<Brain />);
    expect(screen.getByTestId("brain-loading")).toBeTruthy();
    unmount();
    h.loading = false;
    h.error = true;
    render(<Brain />);
    expect(screen.getByTestId("brain-failed").textContent).toBe("H2 could not read what it knows.");
  });
});

describe("brainView", () => {
  it("collapses to eight, shows all on request", () => {
    expect(visibleRows([1, 2, 3], false)).toEqual({ shown: [1, 2, 3], hidden: 0 });
    expect(visibleRows(Array.from({ length: 10 }, (_, i) => i), false)).toEqual({ shown: [0, 1, 2, 3, 4, 5, 6, 7], hidden: 2 });
    expect(visibleRows(Array.from({ length: 10 }, (_, i) => i), true).hidden).toBe(0);
  });
  it("small rules", () => {
    expect(canNeverFlag("store")).toBe(true);
    expect(canNeverFlag("category")).toBe(true);
    expect(canNeverFlag("bill")).toBe(false);
    expect(whoWords("  ")).toBe("a member");
    expect(errorWords({ data: { error: "H2 already holds 200 things you told it. Delete one first." } })).toContain("200");
    expect(errorWords(new Error("x"))).toBe("That did not go through. Try again.");
  });
});
