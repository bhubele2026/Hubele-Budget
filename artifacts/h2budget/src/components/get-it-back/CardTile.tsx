import type { GetItBack, GetItBackCard, GetItBackEarn } from "@workspace/api-client-react/features";
import { Card, Chip, GrowFill, Help, cents, table, th, whole } from "@/ui";
import { shortDate } from "@/lib/dates";
import { balanced, cardOf, DASH, listSource, piece, rateWords, rowsSource, type CardId } from "./model";
import { Fig } from "./parts";

export const VERDICT_WORD = { keep: "Keep", use_credits: "Use the credits", ask_offer: "Ask for an offer, else downgrade" } as const;

const figureBtn = "-mx-1.5 w-fit flex-col items-start justify-start px-1.5 py-0.5";

function Figure({ name, value, label, source, testId }: { name: string; value: string; label: string; source: Parameters<typeof Fig>[0]["source"]; testId: string }) {
  return (
    <Fig label={label} source={source} className={figureBtn} data-testid={testId}>
      <span className="text-micro font-medium text-secondary-ink">{name}</span>
      <span className="fig text-title font-medium text-foreground sm:text-medium sm:tracking-figure">{value}</span>
    </Fig>
  );
}

function EarnRow({ e, card, year, cardLabel, linked }: { e: GetItBackEarn; card: GetItBackCard; year: number; cardLabel: (k: string) => string; linked: boolean }) {
  const source = () => rowsSource({ rowKey: `earn:${e.ref}`, year, title: e.label, cardLabel, amountHead: "Earned" });
  const capPct = e.cap != null && e.cap > 0 ? Math.min(100, ((e.capUsed ?? 0) / e.cap) * 100) : 0;
  const cell = (children: React.ReactNode, label: string, className = "") => (
    <td className={`border-b border-brand-line px-1 py-1 text-label ${className}`}>
      <Fig label={label} source={source} className="w-full justify-end px-1">
        {children}
      </Fig>
    </td>
  );
  return (
    <tr data-testid={`gib-earn-${e.ref}`}>
      <td className="w-full max-w-0 border-b border-brand-line py-1 pl-0 pr-1 text-label">
        <Fig label={`Show the charges for ${e.label}`} source={source} className="flex w-full min-w-0 flex-col items-stretch justify-center px-1" title={e.label}>
          <span className="block truncate font-medium text-foreground" title={e.label}>
            {e.label}
          </span>
          {e.cap != null ? (
            <span className="mt-1 block" data-testid={`gib-cap-${e.ref}`}>
              <span className="block h-0.5 w-full rounded-full bg-track" aria-hidden>
                <span className="block h-full rounded-full" style={{ width: `${linked ? capPct : 0}%`, background: "var(--color-brand-fill)" }} />
              </span>
              <span className="fig mt-0.5 block truncate text-micro text-secondary-ink">
                {linked && e.capUsed != null ? whole(e.capUsed) : DASH} of {whole(e.cap)}
              </span>
            </span>
          ) : null}
        </Fig>
      </td>
      {cell(<span className="fig text-foreground">{rateWords(e.rate, card.rewardKind)}</span>, `Show the charges at the ${e.label} rate`)}
      {cell(<span className="fig whitespace-nowrap text-secondary-ink">{linked ? cents(e.spend) : DASH}</span>, `Show the ${e.label} spend`, "max-sm:hidden")}
      {cell(
        <span className="fig whitespace-nowrap text-right font-medium text-foreground">
          {linked ? cents(e.earned) : DASH}
          {linked && card.rewardKind === "points" ? <span className="block text-micro font-normal text-secondary-ink">{Math.round(e.points).toLocaleString("en-US")} pts</span> : null}
        </span>,
        `Show what ${e.label} earned`,
      )}
    </tr>
  );
}

export function CardTile({ c, ids, data }: { c: GetItBackCard; ids: Map<string, CardId>; data: GetItBack }) {
  const year = data.year;
  const card = cardOf(ids, c.key);
  const cardLabel = (k: string) => cardOf(ids, k).label;
  const rows = (rowKey: string, title: string) => () => rowsSource({ rowKey, year, title, cardLabel });
  const linked = c.linked;
  // A credit marked by hand counts on an unlinked card too.
  const seen = linked || c.back > 0;
  const fee = c.fee;
  const cashName = c.rewardKind === "points" ? "Points" : "Cash back";
  const stated = c.cashBackSource === "stated";
  // "No fee this year" is a card with a yearly fee that none of this year's dates or rows charged.
  const feeWords =
    fee !== 0
      ? [`Fee ${whole(fee)}`, c.feePostedOn ? `posted ${shortDate(c.feePostedOn)}` : null, c.feeDate ? `posts ${shortDate(c.feeDate)}` : null, c.feeNotSeen ? "not seen" : null].filter(Boolean).join(" · ")
      : c.feeNotSeen
        ? "Fee not seen"
        : c.annualFee == null
          ? `Fee ${DASH}`
          : c.annualFee === 0
            ? "No fee"
            : "No fee this year";
  const backSource = () =>
    listSource({
      id: `card-back-${c.key}-${year}`,
      title: `${c.label}: got back`,
      one: "part",
      many: "parts",
      empty: "Nothing back yet.",
      pieces: balanced(
        [
          { ...piece("credits", "Credits", c.credits), drill: rows(`card:${c.key}:credits`, `${c.label}: credits`)() },
          { ...piece("cash", cashName, c.cashBack), drill: rows(`card:${c.key}:cashBack`, `${c.label}: rewards`)() },
        ],
        c.back,
      ),
    });
  const feeSource = rows(`card:${c.key}:fees`, `${c.label}: fee`);
  const netSource = () =>
    listSource({
      id: `card-net-${c.key}-${year}`,
      title: `${c.label}: net`,
      one: "part",
      many: "parts",
      empty: "Nothing yet.",
      pieces: balanced([{ ...piece("back", "Got back", c.back), drill: backSource() }, { ...piece("fee", "Annual fee", -fee), drill: feeSource() }], c.net),
    });
  const net = !seen ? DASH : c.net > 0 ? `Ahead ${whole(c.net)}` : c.net < 0 ? `Behind ${whole(-c.net)}` : "Even";
  const past = seen && fee > 0 && c.back > fee;
  const pct = !seen || fee <= 0 ? 0 : Math.min(100, (c.back / fee) * 100);
  const r = c.renewal?.show && c.renewal.verdict ? c.renewal : null;

  return (
    <Card data-testid={`gib-card-${c.key}`} className="flex min-w-0 flex-col">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: card.color }} />
          <h3 className="min-w-0 truncate text-title font-medium text-foreground" title={c.label}>
            {c.label}
          </h3>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!linked ? <Chip>Not linked</Chip> : null}
          {c.rewardKind === "points" && c.pointValue != null ? <Help>{`1 point = ${+(c.pointValue * 100).toFixed(2)}¢`}</Help> : null}
        </div>
      </div>

      <Fig label={`Show the fee for ${c.label}`} source={feeSource} className="-mx-1.5 mt-1 w-fit justify-start px-1.5" data-testid={`gib-fee-${c.key}`}>
        <span className="fig text-label text-secondary-ink">{feeWords}</span>
      </Fig>

      <div className="mt-3 grid grid-cols-3 gap-3">
        <Figure name="Got back" value={seen ? whole(c.back) : DASH} label={`Show what ${c.label} gave back`} source={backSource} testId={`gib-got-${c.key}`} />
        <Figure name="Net" value={net} label={`Show ${c.label} net of its fee`} source={netSource} testId={`gib-net-${c.key}`} />
        <Figure name="Spent" value={linked ? whole(c.spend) : DASH} label={`Show the ${c.label} spend`} source={rows(`card:${c.key}:spend`, `${c.label}: spend`)} testId={`gib-spend-${c.key}`} />
      </div>

      {stated ? (
        <Fig
          label={`Show the ${c.label} figure from the issuer`}
          source={rows(`card:${c.key}:cashBack`, `${c.label}: rewards`)}
          className="-mx-1.5 mt-1 flex w-fit flex-wrap items-center justify-start gap-2 px-1.5"
          data-testid={`gib-stated-${c.key}`}
        >
          <span className="fig text-label font-medium text-foreground">
            {cashName} {whole(c.cashBack)}
          </span>
          <Chip>Issuer's figure</Chip>
          {c.statedAsOf ? <span className="text-micro text-secondary-ink">as of {shortDate(c.statedAsOf)}</span> : null}
        </Fig>
      ) : null}

      <Fig label={`Show ${c.label} money back against its fee`} source={backSource} className="mt-1 flex w-full min-w-0 hover:bg-transparent" data-testid={`gib-meter-${c.key}`}>
        <span className="block h-1.5 w-full rounded-full bg-track" role="img" aria-label={!seen ? "Not linked" : past ? "Past the fee" : `${Math.round(pct)}% of the fee back`}>
          <span className="block h-full" style={{ ["--gib-accent" as string]: card.color }}>
            <GrowFill pct={pct} className="bg-[var(--gib-accent)]" />
          </span>
        </span>
      </Fig>

      <div className="mt-1 min-h-10">
        {r ? (
          <Fig
            label={`Show the year behind ${c.label}'s renewal`}
            source={rows(`renewal:${c.key}`, `${c.label}: renewal`)}
            className="flex w-full flex-wrap justify-between gap-2 rounded-control bg-chip-bg px-3 py-2"
            data-testid={`gib-renewal-${c.key}`}
          >
            <span className="text-body font-medium text-foreground">{VERDICT_WORD[r.verdict!]}</span>
            <span className={`fig text-label ${r.verdict === "ask_offer" ? "text-bad-ink" : "text-secondary-ink"}`}>
              {r.daysToFee} {r.daysToFee === 1 ? "day" : "days"}
            </span>
          </Fig>
        ) : null}
      </div>

      {c.earn.length > 0 && stated ? (
        <Fig
          label={`Show H2's count for ${c.label}`}
          source={rows(`card:${c.key}:estimated`, `${c.label}: H2's count`)}
          className="-mx-1.5 mt-2 w-fit justify-start px-1.5"
          data-testid={`gib-estimated-${c.key}`}
        >
          <span className="fig text-micro text-secondary-ink">H2's count {linked ? whole(c.estimated) : DASH}</span>
        </Fig>
      ) : null}
      {c.earn.length > 0 ? (
        <table className={`${table} mt-2`} data-testid={`gib-earn-table-${c.key}`}>
          <thead>
            <tr>
              <th className={`${th} !px-1`}>Earns on</th>
              <th className={`${th} !px-2 text-right`}>Rate</th>
              <th className={`${th} !px-2 text-right max-sm:hidden`}>Spend</th>
              <th className={`${th} !px-2 text-right`}>Earned</th>
            </tr>
          </thead>
          <tbody>
            {c.earn.map((e) => (
              <EarnRow key={e.ref} e={e} card={c} year={year} cardLabel={cardLabel} linked={linked} />
            ))}
          </tbody>
        </table>
      ) : null}
    </Card>
  );
}
