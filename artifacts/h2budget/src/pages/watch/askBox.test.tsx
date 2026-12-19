import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { invalidateAfterWrite, shouldInvalidateAfterWrite, WATCH_ASK_HISTORY_KEY, WATCH_ASK_META, WATCH_ASK_MUTATION_KEY } from "@/lib/mutationInvalidation";

// (W5) The Ask box against mocked hooks: what it shows, what it sends, what it never fires.

const h = vi.hoisted(() => ({
  history: [] as Array<{ id: string; question: string; answer: string; mode: string; capped: boolean }>,
  historyOptions: [] as unknown[],
  mutationOptions: [] as unknown[],
  mutate: vi.fn(),
  state: { isPending: false, isError: false, data: undefined as unknown, error: null as unknown },
}));
vi.mock("@workspace/api-client-react/features", () => ({
  getGetWatchAskHistoryQueryKey: () => ["/api/watch/ask/history"],
  useGetWatchAskHistory: (opts: unknown) => {
    h.historyOptions.push(opts);
    return { data: { items: h.history } };
  },
  useAskWatch: (opts: unknown) => {
    h.mutationOptions.push(opts);
    return { ...h.state, mutate: h.mutate };
  },
}));

import AskBox, { ASK_MAX_CHARS, SHOWN_HISTORY } from "./AskBox";

const renderBox = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AskBox />
    </QueryClientProvider>,
  );

beforeEach(() => {
  h.history = [];
  h.historyOptions = [];
  h.mutationOptions = [];
  h.mutate.mockReset();
  h.state = { isPending: false, isError: false, data: undefined, error: null };
});
afterEach(cleanup);

describe("Ask box", () => {
  it("sends the trimmed question and nothing else; an empty box cannot send", () => {
    renderBox();
    expect((screen.getByTestId("ask-submit") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("ask-input"), { target: { value: "  how are we doing on dining?  " } });
    fireEvent.click(screen.getByTestId("ask-submit"));
    expect(h.mutate).toHaveBeenCalledWith({ data: { question: "how are we doing on dining?" } });
    expect((screen.getByTestId("ask-input") as HTMLInputElement).maxLength).toBe(ASK_MAX_CHARS);
  });

  it("shows the answer as written, with a quiet line only when it came from fixed rules", () => {
    h.state.data = { answer: "$79 left this week of $150.\nSpent $71.", mode: "ai", capped: false };
    const { rerender } = renderBox();
    expect(screen.getByTestId("ask-answer").textContent).toContain("$79 left this week of $150.");
    expect(screen.queryByTestId("ask-fixed-note")).toBeNull();
    h.state.data = { answer: "Nothing is over this month.", mode: "fixed", capped: false };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AskBox />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("ask-fixed-note").textContent).toBe("Answered by fixed rules.");
    h.state.data = { answer: "x", mode: "fixed", capped: true };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AskBox />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("ask-fixed-note").textContent).toContain("Daily AI limit reached");
  });

  it("loading and error states", () => {
    h.state.isPending = true;
    const { rerender } = renderBox();
    expect(screen.getByTestId("ask-loading")).toBeTruthy();
    expect((screen.getByTestId("ask-submit") as HTMLButtonElement).disabled).toBe(true);
    h.state = { isPending: false, isError: true, data: undefined, error: { status: 429 } };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AskBox />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("ask-error").textContent).toBe("One question every few seconds.");
    h.state.error = { status: 500 };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AskBox />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("ask-error").textContent).toBe("H2 could not answer. Try again.");
  });

  it("lists the last few questions; picking one fills the box", () => {
    h.history = Array.from({ length: 7 }, (_, i) => ({ id: `q${i}`, question: `question ${i}`, answer: `answer ${i}`, mode: "fixed", capped: false }));
    renderBox();
    const items = screen.getAllByTestId("ask-history-item");
    expect(items).toHaveLength(SHOWN_HISTORY);
    expect(within(items[0]!).getByText("question 0")).toBeTruthy();
    fireEvent.click(items[1]!);
    expect((screen.getByTestId("ask-input") as HTMLInputElement).value).toBe("question 1");
  });

  it("shows the answer on screen once: its history row is left out of the list", () => {
    h.history = [
      { id: "a", question: "what is over?", answer: "Nothing is over this month.", mode: "fixed", capped: false },
      { id: "b", question: "next bill", answer: "Next bill: Cedar Rent.", mode: "fixed", capped: false },
    ];
    h.state = { ...h.state, data: { answer: "Nothing is over this month.", mode: "fixed", capped: false, figuresUsed: [], toolsUsed: [] }, variables: { data: { question: "what is over?" } } } as typeof h.state;
    renderBox();
    const items = screen.getAllByTestId("ask-history-item");
    expect(items).toHaveLength(1);
    expect(within(items[0]!).getByText("next bill")).toBeTruthy();
  });

  it("reads history with an explicit stale time, and a question never fires the write-invalidation rule", () => {
    renderBox();
    const q = (h.historyOptions[0] as { query: { staleTime: number; gcTime: number } }).query;
    expect(q.staleTime).toBeGreaterThan(0);
    expect(q.gcTime).toBeGreaterThan(q.staleTime);
    const m = (h.mutationOptions[0] as { mutation: { mutationKey: unknown; meta: Record<string, unknown> } }).mutation;
    expect(m.mutationKey).toEqual(WATCH_ASK_MUTATION_KEY);
    expect(m.meta).toBe(WATCH_ASK_META);
    expect(shouldInvalidateAfterWrite(m.meta)).toBe(false);
    expect(WATCH_ASK_HISTORY_KEY).toEqual(["/api/watch/ask/history"]);
    // and the central rule still exists for every other write
    expect(typeof invalidateAfterWrite).toBe("function");
  });
});
