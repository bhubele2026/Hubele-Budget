import { useId, useState } from "react";
import type { GoalMove, GoalSpendCandidate } from "@workspace/api-client-react";
import { useAdjust, useGoalCandidates, useGoalMoves, useSpend, useUndo } from "./savingsApi";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { btn, btnLink, btnSecondary, fieldLabel, Help, input } from "@/ui";
import { cn } from "@/lib/utils";
import { dayLabel, money, PanelError, PanelSkeleton } from "./shared";

/**
 * (SAVINGS) "Use it": the owner's raise stays in checking but is hidden as Savings. It is NOT for paying cards.
 * To use it, pick a charge that already left checking and say Savings paid for it; Savings drops by that amount.
 * This whole panel is a lazy chunk, and nothing here is asked for until it is open (`enabled: open`).
 * Every figure is the server's; the only arithmetic is the cap on the amount typed (the smaller of what is held and
 * the charge), which the server enforces again.
 */

const CENTS = /^\d{1,8}(\.\d{1,2})?$/;
const SIGNED = /^-?\d{1,8}(\.\d{1,2})?$/;
const toCents = (v: string | number) => Math.round(Number(v) * 100);
const dollars = (c: number) => (c / 100).toFixed(2);
const short = (v: string | number) => money(v).replace(/\.00$/, "");

const ROW =
  "flex w-full min-h-11 items-center gap-3 px-3 py-2 text-left text-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-navy/40";

function Section({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t border-brand-line pt-3 first:border-t-0 first:pt-0">
      <h3 className="flex items-center gap-1.5 text-body font-semibold text-foreground">
        {title}
        {help ? <Help>{help}</Help> : null}
      </h3>
      {children}
    </section>
  );
}

function moveWords(m: GoalMove): string {
  if (m.kind === "paycheck") return "Paycheck";
  if (m.kind === "spent") return m.txnLabel ?? "Charge";
  return m.reason ?? "Correction";
}

function Charges({ goalId, held, enabled }: { goalId: string; held: number; enabled: boolean }) {
  const q = useGoalCandidates(goalId, enabled);
  const spend = useSpend();
  const [picked, setPicked] = useState<GoalSpendCandidate | null>(null);
  const [text, setText] = useState("");
  const amountId = useId();
  const heldC = toCents(held);
  const cap = picked ? Math.min(heldC, toCents(picked.amount)) : 0;
  const ok = !!picked && CENTS.test(text) && toCents(text) > 0 && toCents(text) <= cap;
  const pick = (c: GoalSpendCandidate) => {
    spend.reset();
    setPicked(c);
    setText(dollars(Math.min(heldC, toCents(c.amount))));
  };
  const rows = q.data?.candidates;
  return (
    <Section title="Charges" help="Pick a charge that already left checking. Savings drops by what you enter. It is not for paying cards.">
      {q.isError && !rows ? (
        <PanelError what="The charges" onRetry={() => void q.refetch()} />
      ) : !rows ? (
        <PanelSkeleton rows={3} />
      ) : rows.length === 0 ? (
        <p data-testid="savings-no-charges" className="text-body text-neutral-600">No recent charges.</p>
      ) : (
        <ul className="max-h-56 divide-y divide-brand-line overflow-y-auto rounded-control ring-1 ring-brand-line" aria-label="Recent charges">
          {rows.map((c) => (
            <li key={c.txnId}>
              <button
                type="button"
                data-testid="savings-charge"
                aria-pressed={picked?.txnId === c.txnId}
                onClick={() => pick(c)}
                className={cn(ROW, picked?.txnId === c.txnId ? "bg-brand-tint font-semibold ring-2 ring-inset ring-brand-navy" : "hover:bg-brand-tint")}
              >
                <span className="w-14 shrink-0 text-label text-neutral-600">{dayLabel(c.date)}</span>
                <span className="min-w-0 flex-1 truncate">
                  {c.description}
                  {c.pending ? <span className="ml-1.5 text-label text-neutral-600">Pending</span> : null}
                </span>
                <span className="fig shrink-0 font-medium">{money(c.amount)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {picked ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ok || spend.isPending) return;
            const body = toCents(text) === toCents(picked.amount) ? { txnId: picked.txnId } : { txnId: picked.txnId, amount: dollars(toCents(text)) };
            spend.mutate({ id: goalId, data: body }, { onSuccess: () => { setPicked(null); setText(""); } });
          }}
        >
          <div className="w-32">
            <label htmlFor={amountId} className={fieldLabel}>Amount</label>
            <input
              id={amountId}
              data-testid="savings-amount"
              className={cn(input, "fig")}
              inputMode="decimal"
              autoComplete="off"
              value={text}
              aria-invalid={!ok}
              onChange={(e) => setText(e.target.value.trim())}
            />
          </div>
          <button type="submit" data-testid="savings-confirm" className={btn} disabled={!ok || spend.isPending}>
            {ok ? `Use ${short(text)}` : "Use"}
          </button>
          <button type="button" className={btnSecondary} onClick={() => setPicked(null)}>Cancel</button>
          {!ok && text !== "" ? (
            <p role="status" data-testid="savings-cap" className="basis-full text-label text-neutral-600">
              Up to {short(dollars(cap))}
            </p>
          ) : null}
        </form>
      ) : null}
      {spend.isError ? (
        <p role="alert" data-testid="savings-spend-error" className="text-label font-semibold text-bad-ink">Not saved. Try again.</p>
      ) : null}
    </Section>
  );
}

function Moves({ goalId, enabled }: { goalId: string; enabled: boolean }) {
  const q = useGoalMoves(goalId, 20, enabled);
  const undo = useUndo();
  const rows = q.data?.moves;
  return (
    <Section title="Recent">
      {q.isError && !rows ? (
        <PanelError what="The history" onRetry={() => void q.refetch()} />
      ) : !rows ? (
        <PanelSkeleton rows={2} />
      ) : rows.length === 0 ? (
        <p data-testid="savings-no-moves" className="text-body text-neutral-600">Nothing yet.</p>
      ) : (
        <ul className="divide-y divide-brand-line rounded-control ring-1 ring-brand-line">
          {rows.map((m) => (
            <li key={m.id} data-testid="savings-move" className="flex min-h-11 items-center gap-3 px-3 py-1.5 text-body">
              <span className="w-14 shrink-0 text-label text-neutral-600">{dayLabel(m.movedOn)}</span>
              <span className={cn("min-w-0 flex-1 truncate", m.undoneAt && "text-neutral-500 line-through")}>{moveWords(m)}</span>
              <span className={cn("fig shrink-0 font-medium", m.undoneAt && "text-neutral-500 line-through")}>
                {Number(m.amount) > 0 ? "+" : ""}{money(m.amount)}
              </span>
              {m.undoneAt ? (
                <span className="w-14 shrink-0 text-right text-label text-neutral-600">Undone</span>
              ) : m.kind === "paycheck" ? (
                <span className="w-14 shrink-0" />
              ) : (
                <button
                  type="button"
                  data-testid="savings-undo"
                  className={cn(btnLink, "w-14 shrink-0 justify-center")}
                  disabled={undo.isPending}
                  aria-label={`Undo ${moveWords(m)}`}
                  onClick={() => undo.mutate({ id: goalId, moveId: m.id })}
                >
                  Undo
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {undo.isError ? (
        <p role="alert" data-testid="savings-undo-error" className="text-label font-semibold text-bad-ink">Not undone. Try again.</p>
      ) : null}
    </Section>
  );
}

function Correct({ goalId }: { goalId: string }) {
  const adjust = useAdjust();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [why, setWhy] = useState("");
  const aId = useId();
  const rId = useId();
  const ok = SIGNED.test(amount) && toCents(amount) !== 0 && why.trim().length > 0;
  return (
    <Section title="Correct" help="Fix the held amount by a signed figure, for example when a paycheck added more or less than planned.">
      {!open ? (
        <button type="button" data-testid="savings-correct-open" className={btnLink} onClick={() => setOpen(true)}>Correct</button>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ok || adjust.isPending) return;
            adjust.mutate(
              { id: goalId, data: { amount: dollars(toCents(amount)), reason: why.trim() } },
              { onSuccess: () => { setOpen(false); setAmount(""); setWhy(""); } },
            );
          }}
        >
          <div className="w-28">
            <label htmlFor={aId} className={fieldLabel}>Amount (+ or −)</label>
            <input id={aId} data-testid="savings-adjust-amount" className={cn(input, "fig")} inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value.trim().replace("−", "-"))} />
          </div>
          <div className="min-w-40 flex-1">
            <label htmlFor={rId} className={fieldLabel}>Reason</label>
            <input id={rId} data-testid="savings-adjust-reason" className={input} maxLength={200} autoComplete="off" value={why} onChange={(e) => setWhy(e.target.value)} />
          </div>
          <button type="submit" data-testid="savings-adjust-save" className={btn} disabled={!ok || adjust.isPending}>Save</button>
          <button type="button" className={btnSecondary} onClick={() => setOpen(false)}>Cancel</button>
          {adjust.isError ? (
            <p role="alert" data-testid="savings-adjust-error" className="basis-full text-label font-semibold text-bad-ink">Not saved. Try again.</p>
          ) : null}
        </form>
      )}
    </Section>
  );
}

export default function SavingsPanel({
  goalId, name, held, open, onOpenChange,
}: { goalId: string; name: string; held: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="savings-panel" className="max-h-[90dvh] max-w-lg grid-cols-[minmax(0,1fr)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription className="fig text-body font-semibold text-foreground" data-testid="savings-held">
            {money(held)}
          </DialogDescription>
        </DialogHeader>
        <Charges goalId={goalId} held={Number(held)} enabled={open} />
        <Moves goalId={goalId} enabled={open} />
        <Correct goalId={goalId} />
      </DialogContent>
    </Dialog>
  );
}
