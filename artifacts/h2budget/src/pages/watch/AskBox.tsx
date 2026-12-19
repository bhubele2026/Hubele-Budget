import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetWatchAskHistoryQueryKey, useAskWatch, useGetWatchAskHistory } from "@workspace/api-client-react/features";
import { Card, btn, fieldLabel } from "@/ui";
import { GlideHeight } from "@/components/collapse";
import { WATCH_ASK_HISTORY_KEY, WATCH_ASK_META, WATCH_ASK_MUTATION_KEY } from "@/lib/mutationInvalidation";

// (W5) ASK H2. One input, the answer under it, the last few questions. The answer is the server's: every figure in it
// was checked against what the app's own readers returned (watch/ask/guard.ts); this box only shows it. The Watch page mounts it lazily
// (`lazy(() => import("./AskBox"))`).

export const ASK_MAX_CHARS = 300;
/** How many earlier questions show under the answer. */
export const SHOWN_HISTORY = 4;
const HISTORY_CACHE = { staleTime: 60_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false } as const;

const fixedNote = (capped: boolean): string => (capped ? "Daily AI limit reached. Answered by fixed rules." : "Answered by fixed rules.");

export default function AskBox() {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const history = useGetWatchAskHistory({ query: { queryKey: getGetWatchAskHistoryQueryKey(), ...HISTORY_CACHE } });
  const ask = useAskWatch({
    mutation: {
      mutationKey: WATCH_ASK_MUTATION_KEY,
      meta: WATCH_ASK_META,
      onSuccess: () => void qc.invalidateQueries({ queryKey: WATCH_ASK_HISTORY_KEY }),
    },
  });

  const question = text.trim();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!question || ask.isPending) return;
    ask.mutate({ data: { question } });
  };
  const answer = ask.data;
  const tooFast = (ask.error as { status?: number } | null)?.status === 429;
  // The answer on screen is the newest history row too: show it once, not twice.
  const items = history.data?.items ?? [];
  const showing = answer && items[0]?.question === ask.variables?.data.question && items[0]?.answer === answer.answer;
  const earlier = (showing ? items.slice(1) : items).slice(0, SHOWN_HISTORY);

  return (
    <Card title="Ask H2" className="span-12" data-testid="ask-box">
      <form onSubmit={submit} className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="ask-h2-input" className={fieldLabel}>
            Question
          </label>
          <input
            id="ask-h2-input"
            className="mt-1 h-9 w-full rounded-control bg-white px-3 text-body ring-1 ring-input focus:outline-none focus:ring-2 focus:ring-brand-navy/40"
            value={text}
            maxLength={ASK_MAX_CHARS}
            placeholder="How are we doing on dining?"
            autoComplete="off"
            onChange={(e) => setText(e.target.value)}
            data-testid="ask-input"
          />
        </div>
        <button type="submit" className={`${btn} h-9 min-w-[5.5rem] py-0`} disabled={!question || ask.isPending} data-testid="ask-submit">
          {ask.isPending ? "Asking" : "Ask"}
        </button>
      </form>

      <GlideHeight>
      <div aria-live="polite" className="mt-4" data-testid="ask-answer-area">
        {ask.isPending ? (
          <div className="skeleton h-12 w-full rounded-control" aria-busy="true" data-testid="ask-loading" />
        ) : ask.isError ? (
          <p className="text-body text-bad-ink" role="alert" data-testid="ask-error">
            {tooFast ? "One question every few seconds." : "H2 could not answer. Try again."}
          </p>
        ) : answer ? (
          <div data-testid="ask-answer">
            <p className="whitespace-pre-line text-body text-foreground">{answer.answer}</p>
            {answer.mode === "fixed" ? (
              <p className="mt-2 text-micro text-secondary-ink" data-testid="ask-fixed-note">
                {fixedNote(answer.capped)}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      </GlideHeight>

      <GlideHeight>
      {earlier.length > 0 ? (
        <ul className="mt-4 divide-y divide-brand-line border-t border-brand-line" data-testid="ask-history">
          {earlier.map((h) => (
            <li key={h.id} className="py-2">
              <button type="button" className="press block w-full min-h-9 text-left" onClick={() => setText(h.question)} data-testid="ask-history-item">
                <span className="block truncate text-body font-medium text-foreground">{h.question}</span>
                <span className="line-clamp-2 whitespace-pre-line text-label text-secondary-ink">{h.answer}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      </GlideHeight>
    </Card>
  );
}
