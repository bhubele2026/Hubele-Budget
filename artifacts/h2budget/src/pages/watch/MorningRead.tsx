import { getGetWatchMorningQueryKey, useGetWatchMorning } from "@workspace/api-client-react/features";
import { Card } from "@/ui";
import { GhostDiv } from "@/components/ui/skeleton";

/**
 * (Watch W2) The morning text, as the app shows it: the words H2 texts (or would text, until texting is connected)
 * every morning, and when it was written. One small presentational piece for the Watch page to mount; it reads
 * `GET /watch/morning` itself and holds no state.
 */

const STATUS: Record<string, string> = {
  sent: "Texted",
  previewed: "Previewed, not texted",
  drafted: "Written, not texted",
  failed: "Could not be texted",
  skipped: "Skipped",
};

function dayLabel(forDate: string): string {
  const d = new Date(`${forDate}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" });
}

export function MorningRead() {
  const q = useGetWatchMorning({ query: { queryKey: getGetWatchMorningQueryKey(), staleTime: 60_000, gcTime: 30 * 60_000 } });
  const m = q.data?.morning ?? null;
  // Still reading: the card's frame at its usual height, so the page does not move when the words land. Nothing written yet: no card.
  if (q.isLoading) return <GhostDiv className="skeleton h-[150px] w-full rounded-card" aria-busy="true" />;
  if (!m) return null;
  return (
    <Card title="This morning" aside={dayLabel(m.forDate)} className="span-12" data-testid="morning-read">
      <p className="whitespace-pre-line text-body text-foreground" data-testid="morning-read-text">
        {m.text}
      </p>
      <p className="mt-2 text-micro text-secondary-ink" data-testid="morning-read-meta">
        {STATUS[m.status] ?? m.status} · written {timeLabel(m.generatedAt)}
      </p>
    </Card>
  );
}
