// (Get it back) An invented household's card plan at its biggest: four cards, one with twelve credits and six earn rows and
// long names, one not linked. Round made-up figures; no real card, no real amount. Also the page test's fixture.
const TODAY = "2026-11-10";
const YEAR = 2026;
const pad = (n) => String(n).padStart(2, "0");
const lastDay = (m) => new Date(Date.UTC(YEAR, m, 0)).getUTCDate();
const SPAN = { monthly: 1, quarterly: 3, halfyear: 6, yearly: 12, once: 12 };
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

function cells(period, amount, pattern, linked, kind, count) {
  const span = SPAN[period];
  const out = [];
  for (let start = 1, i = 0; start <= 12; start += span, i++) {
    const periodStart = `${YEAR}-${pad(start)}-01`;
    const periodEnd = `${YEAR}-${pad(start + span - 1)}-${pad(lastDay(start + span - 1))}`;
    let state = periodStart > TODAY ? "coming" : periodEnd < TODAY ? (pattern[i % pattern.length] ?? "used") : pattern.includes("partial") ? "partial" : "open";
    if (!linked) state = "not_linked";
    const got = state === "used" ? amount ?? 0 : state === "partial" ? Math.round((amount ?? 0) / 2) : 0;
    const uses = kind === "perk" ? (state === "used" ? count ?? 1 : state === "partial" ? 1 : 0) : 0;
    out.push({ periodStart, periodEnd, monthStart: start, monthSpan: span, state, got: kind === "perk" ? 0 : got, amount, uses, marks: [] });
  }
  return out;
}

const credit = (cardKey, ref, label, period, amount, pattern = ["used"], linked = true) => ({
  ref, label, cardKey, kind: "credit", period, amount, count: null, cells: cells(period, amount, pattern, linked, "credit", null),
});
const perk = (cardKey, ref, label, period, count, pattern = ["used"], linked = true) => ({
  ref, label, cardKey, kind: "perk", period, amount: null, count, cells: cells(period, null, pattern, linked, "perk", count),
});

const schedule = [
  credit("a", "dining", "Dining credit", "monthly", 10, ["used", "used", "missed"]),
  credit("a", "ride", "Ride credit", "monthly", 20, ["used"]),
  credit("a", "streaming", "Streaming and digital entertainment services credit, enrollment required", "monthly", 20, ["used", "partial"]),
  credit("a", "delivery", "Delivery credit", "monthly", 10, ["missed"]),
  credit("a", "airline", "Airline fee credit", "yearly", 200, ["partial"]),
  credit("a", "hotel", "Hotel credit", "halfyear", 100, ["used"]),
  credit("a", "shop", "Department store credit", "halfyear", 50, ["missed"]),
  credit("a", "fitness", "Fitness membership credit", "quarterly", 75, ["used", "missed"]),
  credit("a", "clear", "Screening membership credit", "yearly", 200, ["open"]),
  credit("a", "wellness", "Wellness subscription credit", "monthly", 15, ["used"]),
  credit("a", "events", "Event tickets credit", "quarterly", 50, ["used"]),
  credit("a", "bonus", "Welcome offer credit", "once", 100, ["open"]),
  credit("b", "coffee", "Coffee credit", "monthly", 10, ["used", "used", "used", "missed"]),
  credit("b", "grocer", "Grocery delivery credit", "monthly", 10, ["used"]),
  perk("a", "lounge", "Lounge visits", "yearly", 10, ["partial"]),
  perk("b", "night", "Free night at a partner hotel", "yearly", 1, ["open"]),
  perk("c", "bag", "First checked bag free on every flight booked with the card", "quarterly", null, ["used"]),
  credit("d", "gas", "Fuel credit", "monthly", 10, [], false),
];

const open = (c) => c.periodStart <= TODAY && c.periodEnd >= TODAY;
const creditRows = schedule.filter((r) => r.kind === "credit");
const HOW = { dining: "Pay at a listed restaurant with the card", ride: "Add the card in the ride app", streaming: "Turn the benefit on, then pay the bill with the card" };
const doNow = creditRows
  .flatMap((r) =>
    r.cells
      .filter((c) => open(c) && (c.state === "open" || c.state === "partial"))
      .map((c) => ({
        ref: r.ref, label: r.label, cardKey: r.cardKey, amount: r.amount, got: c.got, left: r.amount - c.got,
        periodStart: c.periodStart, periodEnd: c.periodEnd, daysLeft: r.ref === "dining" ? 3 : daysBetween(TODAY, c.periodEnd),
        needsEnroll: r.ref === "streaming" || r.ref === "clear", how: HOW[r.ref] ?? null, source: "rows",
      })),
  )
  .sort((a, b) => a.daysLeft - b.daysLeft);

const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);
const creditsOf = (key) => sum(creditRows.filter((r) => r.cardKey === key), (r) => sum(r.cells, (c) => c.got));

const earn = (ref, label, rate, spend, kind, cap = null) => {
  const points = kind === "points" ? spend * rate : 0;
  const earned = kind === "points" ? points * 0.006 : spend * rate;
  return { ref, label, rate, spend, earned: Math.round(earned * 100) / 100, points, cap, capUsed: cap == null ? null : Math.min(cap, spend) };
};
const EARN = {
  a: [
    earn("e-air", "Flights booked direct with the airline or on the travel portal", 5, 2000, "points"),
    earn("e-hotel", "Prepaid hotels", 5, 600, "points"),
    earn("e-dining", "Restaurants", 4, 3000, "points"),
    earn("e-grocery", "Groceries", 4, 9000, "points", 25000),
    earn("e-gas", "Gas", 3, 1200, "points"),
    earn("e-other", "Everything else", 1, 4000, "points"),
  ],
  b: [earn("e-b-grocery", "Groceries", 0.06, 6000, "cash", 6000), earn("e-b-stream", "Streaming", 0.06, 500, "cash"), earn("e-b-other", "Everything else", 0.01, 3000, "cash")],
  c: [earn("e-c-flights", "Flights", 2, 1500, "points"), earn("e-c-other", "Everything else", 1, 800, "points")],
  d: [earn("e-d-gas", "Gas", 0.02, 0, "cash")],
};

const card = (key, label, o) => {
  const e = EARN[key];
  const credits = creditsOf(key);
  const cashBack = o.linked ? Math.round(sum(e, (x) => x.earned) * 100) / 100 : 0;
  const back = credits + cashBack;
  return {
    key, label, linked: o.linked, rewardKind: o.kind, pointValue: o.kind === "points" ? 0.006 : null, annualFee: o.fee,
    fee: o.fee ?? 0, feeDate: o.feePostedOn ? null : o.feeDate, feePostedOn: o.feePostedOn ?? null, feeNotSeen: false,
    credits, cashBack, estimated: cashBack, stated: null, statedAsOf: null, cashBackSource: "estimated", points: sum(e, (x) => x.points), back, net: back - (o.fee ?? 0), spend: sum(e, (x) => x.spend),
    renewal: o.renewal ? { show: true, verdict: o.renewal, daysToFee: o.days, windowStart: "2025-12-01", windowEnd: "2026-11-30", back, fee: o.fee ?? 0, unusedCredits: 40 } : null,
    earn: e,
  };
};

const cards = [
  card("a", "Card A with a very long household name", { linked: true, kind: "points", fee: 700, feeDate: null, feePostedOn: "2026-01-15", renewal: "keep", days: 66 }),
  card("b", "Card B", { linked: true, kind: "cash", fee: 100, feeDate: "2026-12-05", renewal: "use_credits", days: 25 }),
  card("c", "Card C", { linked: true, kind: "points", fee: 300, feeDate: "2026-12-01", renewal: "ask_offer", days: 21 }),
  card("d", "Card D", { linked: false, kind: "cash", fee: 0, feeDate: null }),
];

const fees = sum(cards, (c) => c.annualFee ?? 0);
const credits = sum(cards, (c) => c.credits);
const cashBack = Math.round(sum(cards, (c) => c.cashBack) * 100) / 100;
const back = credits + cashBack;
const leftOnTable = sum(creditRows, (r) => sum(r.cells, (c) => (c.periodEnd < TODAY && c.state !== "not_linked" ? r.amount - c.got : 0)));

const marks = { lounge: [{ id: "m-1", usedOn: "2026-03-14" }], night: [], bag: [{ id: "m-2", usedOn: "2026-10-02" }, { id: "m-3", usedOn: "2026-10-20" }] };
const perks = schedule
  .filter((r) => r.kind === "perk")
  .map((r) => {
    const cur = r.cells.find(open);
    return {
      ref: r.ref, label: r.label, cardKey: r.cardKey, period: r.period, count: r.count, uses: marks[r.ref].length,
      periodEnd: cur.periodEnd, daysLeft: daysBetween(TODAY, cur.periodEnd), how: null, marks: marks[r.ref],
    };
  });

for (const row of schedule) for (const c of row.cells) c.marks = (marks[row.ref] ?? []).filter((m) => m.usedOn >= c.periodStart && m.usedOn <= c.periodEnd).reverse();

export const getItBack = {
  asOf: TODAY,
  year: YEAR,
  rowsCut: false,
  years: [2025, 2026, 2027],
  summary: { fees, credits, cashBack, back, net: back - fees, leftOnTable, creditsAvailable: sum(doNow, (d) => d.left) },
  cards,
  doNow,
  schedule,
  whichCard: [
    { ref: "w-dining", label: "Restaurants", cardKey: "a", earnRef: "e-dining", rate: 4, rewardKind: "points" },
    { ref: "w-grocery", label: "Groceries", cardKey: "b", earnRef: "e-b-grocery", rate: 0.06, rewardKind: "cash" },
    { ref: "w-air", label: "Flights booked direct with the airline or on the travel portal", cardKey: "a", earnRef: "e-air", rate: 5, rewardKind: "points" },
    { ref: "w-gas", label: "Gas", cardKey: "a", earnRef: "e-gas", rate: 3, rewardKind: "points" },
    { ref: "w-other", label: "Everything else", cardKey: "b", earnRef: null, rate: 0.01, rewardKind: "cash" },
  ],
  perks,
};

/** A plan with no rules loaded at all. */
export const getItBackNone = {
  asOf: TODAY, year: YEAR, rowsCut: false, years: [2025, 2026, 2027], summary: { fees: 0, credits: 0, cashBack: 0, back: 0, net: 0, leftOnTable: 0, creditsAvailable: 0 },
  cards: [], doNow: [], schedule: [], whichCard: [], perks: [],
};

/** Three rows that add to a made-up total: enough to draw any pop-up. */
export function getItBackRows(q) {
  const key = q.get("key");
  const spend = /:spend$/.test(key);
  const rows = [40, 30, 20].map((amount, i) => ({
    id: `row-${i}`, date: `2026-11-0${3 + i}`, name: ["Corner Grocer", "Lakeside Diner", "Harbor Rides"][i], accountName: "Card A",
    cardKey: "a", amount, spend: spend ? amount : amount * 10, kind: "purchase",
  }));
  return { key, year: Number(q.get("year") || YEAR), rowsCut: false, total: 90, spendTotal: 900, count: 3, truncated: false, limit: 100, rows };
}
