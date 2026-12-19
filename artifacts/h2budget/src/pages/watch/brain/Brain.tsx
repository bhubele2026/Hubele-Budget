// ⭐ (Watch W6) WHAT H2 KNOWS ABOUT US. The Brain section of the Watch page: the sentences H2 learned overnight (each
// composed by the server from a page's own figures), the decisions and notes the household told it, and a box to tell it
// more. Nothing is computed here. ⚠️ A taught fact or a decision is what a member typed: it is rendered as a plain text
// node, never as markup, and never edited on the way in or out.
import { useState } from "react";
import {
  useDeleteBrainFact,
  useGetWatchBrain,
  useLearnBrainNow,
  useMarkBrainFactWrong,
  usePatchBrainFact,
  useTeachBrainFact,
  type BrainFact,
  type WatchExpectedRule,
} from "@workspace/api-client-react/features";
import { useGetBillsSummary, useListCategories, useListDebts } from "@workspace/api-client-react";
import { useOwner } from "@/hooks/useOwner";
import { shortDateOfInstant } from "@/lib/dates";
import { Card, Chip, Label, btn, btnLink, btnLinkDanger, btnSecondary, input } from "@/ui";
import { BestCut, ExpectedRule, useLearned } from "../learned/Learned";
import { ABOUT_OPTIONS, canNeverFlag, errorWords, MAX_STATEMENT, TOPIC_TITLES, visibleRows, whoWords, type AboutKind } from "./brainView";

const MIN = 60_000;
const BRAIN_CACHE = { staleTime: 5 * MIN, gcTime: 30 * MIN } as const;
const LIST_CACHE = { staleTime: 10 * MIN, gcTime: 60 * MIN } as const;

const CONTROL = "h-8";
const SELECT = `${CONTROL} rounded-control bg-white px-2.5 text-label text-foreground ring-1 ring-input focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40`;

type About = { type: "store" | "category" | "bill" | "debt"; key: string; label: string };

/** The subject picker: a store is typed; a category, bill or debt is picked from the page's own list (read only when chosen). */
function AboutPicker({ kind, value, onChange }: { kind: Exclude<AboutKind, "none">; value: About | null; onChange: (a: About | null) => void }) {
  if (kind === "store") {
    return (
      <input
        className={`${input} ${CONTROL} !py-0`}
        placeholder="Store name"
        maxLength={80}
        aria-label="Store name"
        value={value?.label ?? ""}
        onChange={(e) => onChange(e.target.value.trim() === "" ? null : { type: "store", key: e.target.value, label: e.target.value.trim() })}
        data-testid="brain-about-store"
      />
    );
  }
  return <ListPicker kind={kind} value={value} onChange={onChange} />;
}

function ListPicker({ kind, value, onChange }: { kind: "category" | "bill" | "debt"; value: About | null; onChange: (a: About | null) => void }) {
  const categories = useListCategories({ query: { ...LIST_CACHE, enabled: kind === "category" } as never });
  const bills = useGetBillsSummary(undefined, { query: { ...LIST_CACHE, enabled: kind === "bill" } as never });
  const debts = useListDebts({ query: { ...LIST_CACHE, enabled: kind === "debt" } as never });
  const options: Array<{ id: string; name: string }> =
    kind === "category"
      ? (categories.data ?? []).filter((c) => c.kind === "expense").map((c) => ({ id: c.id, name: c.name }))
      : kind === "bill"
        ? (bills.data?.bills ?? []).filter((r) => r.item.active === "true").map((r) => ({ id: r.item.id, name: r.item.name }))
        : (debts.data ?? []).filter((d) => d.status === "active").map((d) => ({ id: d.id, name: d.name }));
  return (
    <select
      className={SELECT}
      aria-label={`Pick a ${kind}`}
      value={value?.key ?? ""}
      onChange={(e) => {
        const o = options.find((x) => x.id === e.target.value);
        onChange(o ? { type: kind, key: o.id, label: o.name } : null);
      }}
      data-testid={`brain-about-${kind}`}
    >
      <option value="">Pick one</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

function TellBox() {
  const teach = useTeachBrainFact();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<AboutKind>("none");
  const [about, setAbout] = useState<About | null>(null);
  const [never, setNever] = useState(false);
  const [decision, setDecision] = useState(false);
  const ready = text.trim() !== "" && (kind === "none" || about !== null) && (!never || (canNeverFlag(kind) && about !== null));

  const submit = () => {
    if (!ready) return;
    teach.mutate(
      {
        data: {
          statement: text,
          kind: decision ? "decision" : "taught",
          ...(kind !== "none" && about ? { about } : {}),
          ...(never && canNeverFlag(kind) ? { neverFlag: true } : {}),
        },
      },
      {
        onSuccess: () => {
          setText("");
          setKind("none");
          setAbout(null);
          setNever(false);
          setDecision(false);
        },
      },
    );
  };

  return (
    <div className="border-t border-brand-line pt-4" data-testid="brain-tell">
      <Label>Tell H2 something</Label>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          className={`${input} ${CONTROL} min-w-[16rem] flex-1 !py-0`}
          placeholder="We never flag the vet. Rent is due on the 1st."
          maxLength={MAX_STATEMENT}
          aria-label="Tell H2 something"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          data-testid="brain-text"
        />
        <select
          className={SELECT}
          aria-label="About"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as AboutKind);
            setAbout(null);
            setNever(false);
          }}
          data-testid="brain-about"
        >
          {ABOUT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.value === "none" ? "About…" : o.label}
            </option>
          ))}
        </select>
        {kind !== "none" ? <AboutPicker key={kind} kind={kind} value={about} onChange={setAbout} /> : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className={`inline-flex items-center gap-2 text-label ${canNeverFlag(kind) ? "text-foreground" : "text-secondary-ink"}`}>
          <input type="checkbox" disabled={!canNeverFlag(kind)} checked={never} onChange={(e) => setNever(e.target.checked)} data-testid="brain-never" />
          Never flag this
        </label>
        <label className="inline-flex items-center gap-2 text-label text-foreground">
          <input type="checkbox" checked={decision} onChange={(e) => setDecision(e.target.checked)} data-testid="brain-decision" />
          This is a decision
        </label>
        <button type="button" className={`${btn} ${CONTROL} !py-0`} disabled={!ready || teach.isPending} onClick={submit} data-testid="brain-save">
          {teach.isPending ? "Saving…" : "Tell H2"}
        </button>
        <span className="fig text-micro text-secondary-ink">{text.length} / {MAX_STATEMENT}</span>
      </div>
      {teach.isError ? (
        <div className="mt-2 text-label text-bad-ink" role="alert" data-testid="brain-error">
          {errorWords(teach.error)}
        </div>
      ) : null}
    </div>
  );
}

function FactRow({ f }: { f: BrainFact }) {
  const patch = usePatchBrainFact();
  const del = useDeleteBrainFact();
  const wrong = useMarkBrainFactWrong();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(f.statement);
  const learned = f.origin === "learned";
  const busy = patch.isPending || del.isPending || wrong.isPending;
  const failed = patch.isError ? patch.error : del.isError ? del.error : wrong.isError ? wrong.error : null;

  return (
    <li className="flex items-start gap-3 border-b border-brand-line py-3 last:border-b-0" data-testid={`brain-fact-${f.id}`}>
      <div className="min-w-0 flex-1">
        {editing ? (
          <div className="flex flex-wrap items-center gap-2">
            <input className={`${input} ${CONTROL} min-w-[16rem] flex-1 !py-0`} maxLength={MAX_STATEMENT} aria-label="Edit" value={draft} onChange={(e) => setDraft(e.target.value)} data-testid={`brain-edit-${f.id}`} />
            <button
              type="button"
              className={`${btn} ${CONTROL} !py-0`}
              disabled={busy || draft.trim() === ""}
              onClick={() => patch.mutate({ id: f.id, data: { statement: draft } }, { onSuccess: () => setEditing(false) })}
              data-testid={`brain-edit-save-${f.id}`}
            >
              Save
            </button>
            <button type="button" className={`${btnSecondary} ${CONTROL} !py-0`} onClick={() => { setEditing(false); setDraft(f.statement); }}>
              Cancel
            </button>
          </div>
        ) : (
          // ⚠️ A text node: what a member typed is never markup. `pre-wrap` keeps their spacing; `break-words` keeps a long word in the row.
          <div className="whitespace-pre-wrap break-words text-label text-foreground" data-testid={`brain-statement-${f.id}`}>
            {f.statement}
          </div>
        )}
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-micro text-secondary-ink">
          {f.origin === "decision" ? <Chip>Decision</Chip> : f.pinned ? <Chip>Pinned</Chip> : null}
          {learned ? (
            <span data-testid={`brain-since-${f.id}`}>Since {shortDateOfInstant(f.since)}</span>
          ) : (
            <span data-testid={`brain-by-${f.id}`}>
              Added by {whoWords(f.authorName)} · {shortDateOfInstant(f.since)}
            </span>
          )}
          {f.neverFlag ? <span>Never flagged</span> : null}
        </div>
        {learned && f.previous ? (
          <div className="mt-0.5 text-micro text-secondary-ink" data-testid={`brain-was-${f.id}`}>
            was: {f.previous.statement} until {shortDateOfInstant(f.previous.until)}
          </div>
        ) : null}
        {failed ? (
          <div className="mt-1 text-micro text-bad-ink" role="alert">
            {errorWords(failed)}
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" className={btnLink} disabled={busy} onClick={() => patch.mutate({ id: f.id, data: { pinned: !f.pinned } })} data-testid={`brain-pin-${f.id}`}>
          {f.pinned ? "Unpin" : "Pin"}
        </button>
        {learned ? (
          <button type="button" className={btnLink} disabled={busy} onClick={() => wrong.mutate({ id: f.id })} data-testid={`brain-wrong-${f.id}`}>
            Wrong
          </button>
        ) : (
          <>
            <button type="button" className={btnLink} disabled={busy || editing} onClick={() => { setDraft(f.statement); setEditing(true); }} data-testid={`brain-edit-open-${f.id}`}>
              Edit
            </button>
            <button type="button" className={btnLinkDanger} disabled={busy} onClick={() => del.mutate({ id: f.id })} data-testid={`brain-delete-${f.id}`}>
              Delete
            </button>
          </>
        )}
      </div>
    </li>
  );
}

function TopicBlock({ topic, facts }: { topic: string; facts: BrainFact[] }) {
  const [expanded, setExpanded] = useState(false);
  const { shown, hidden } = visibleRows(facts, expanded);
  return (
    <section className="border-t border-brand-line pt-4" data-testid={`brain-topic-${topic}`}>
      <Label>{TOPIC_TITLES[topic] ?? topic}</Label>
      <ul className="mt-1">
        {shown.map((f) => (
          <FactRow key={f.id} f={f} />
        ))}
      </ul>
      {hidden > 0 ? (
        <button type="button" className={`${btnLink} mt-2`} onClick={() => setExpanded(true)} data-testid={`brain-showall-${topic}`}>
          Show all {facts.length}
        </button>
      ) : null}
    </section>
  );
}

/** A fact that says "do not flag this" (never-flag), or a rule or decision a member added: one list, with the answered "Expected" rules. */
const isRule = (topic: string, f: BrainFact): boolean => f.neverFlag || topic === "rules";

function RulesBlock({ facts, expected }: { facts: BrainFact[]; expected: WatchExpectedRule[] }) {
  if (facts.length + expected.length === 0) return null;
  return (
    <section className="border-t border-brand-line pt-4" data-testid="brain-rules">
      <Label>Rules and decisions</Label>
      <ul className="mt-1">
        {expected.map((r) => (
          <ExpectedRule key={r.id} rule={r} />
        ))}
        {facts.map((f) => (
          <FactRow key={f.id} f={f} />
        ))}
      </ul>
    </section>
  );
}

export default function Brain() {
  const owner = useOwner();
  const brain = useGetWatchBrain({ query: BRAIN_CACHE as never });
  const learn = useLearnBrainNow();
  const data = brain.data;
  const topics = data?.topics ?? [];
  const learned = useLearned();
  const ruleFacts = topics.flatMap((t) => t.facts.filter((f) => isRule(t.topic, f)));
  const learnedAny = topics.some((t) => t.facts.some((f) => f.origin === "learned"));

  return (
    <Card title="What H2 knows about us" aside={data && data.total > 0 ? `${data.total}` : undefined} className="span-12" data-testid="watch-brain">
      {brain.isLoading ? (
        <div className="py-2 text-body text-secondary-ink" data-testid="brain-loading">
          Reading…
        </div>
      ) : brain.isError ? (
        <div className="py-2 text-body text-secondary-ink" data-testid="brain-failed">
          H2 could not read what it knows.
        </div>
      ) : (
        <div className="grid gap-4">
          {!learnedAny ? (
            <div className="flex flex-wrap items-center justify-between gap-3 py-1" data-testid="brain-empty">
              <div className="text-body text-secondary-ink">H2 learns your household every night. Nothing learned yet.</div>
              {owner === true ? (
                <button type="button" className={btnSecondary} disabled={learn.isPending} onClick={() => learn.mutate()} data-testid="brain-learn-now">
                  {learn.isPending ? "Learning…" : "Learn now"}
                </button>
              ) : null}
            </div>
          ) : data?.lastLearnedAt ? (
            <div className="flex flex-wrap items-center justify-between gap-3" data-testid="brain-learned-at">
              <div className="text-micro text-secondary-ink" data-testid="brain-learned-line">
                {learned.line ? `${learned.line} · ` : ""}Updated {shortDateOfInstant(data.lastLearnedAt)}
              </div>
              {owner === true ? (
                <button type="button" className={btnLink} disabled={learn.isPending} onClick={() => learn.mutate()} data-testid="brain-learn-now">
                  {learn.isPending ? "Learning…" : "Learn now"}
                </button>
              ) : null}
            </div>
          ) : null}
          {learn.isError ? <div className="text-label text-bad-ink">That did not go through. Try again.</div> : null}
          {topics.map((t) => {
            const rest = t.facts.filter((f) => !isRule(t.topic, f));
            return rest.length > 0 ? <TopicBlock key={t.topic} topic={t.topic} facts={rest} /> : null;
          })}
          <BestCut />
          <RulesBlock facts={ruleFacts} expected={learned.expected} />
          <TellBox />
        </div>
      )}
    </Card>
  );
}

