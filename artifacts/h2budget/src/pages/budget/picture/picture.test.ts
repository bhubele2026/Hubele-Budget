// The Picture card's pure models, on an invented household: the river foots, boxes tile the whole area with no overlap, the calendar
// reads Sun to Sat, the funnel's words come from the figures. No figure here is real.
import { describe, expect, it } from "vitest";
import { boxItems, boxLayout, boxText, fitName, boxesHeadline, overSentence, overSummary, squarify } from "./boxesModel";
import { calendarModel, stepOf, unitOf } from "./calendarModel";
import { funnelModel } from "./funnelModel";
import { GUTTER_MAX, LABEL_SLOT, labelPx, riverGutter, riverLegend, riverModel, wrapName } from "./riverModel";
import { weekWords, type Picture, type PictureLine } from "./words";

const line = (name: string, plan: number, actual: number, o: Partial<PictureLine> = {}): PictureLine => {
  const over = o.extraToDebt ? 0 : Math.max(0, actual - plan);
  return {
    categoryId: `cat-${name}`, name, kind: "expense", groupName: "Everyday", sourceKind: "manual", planSource: "bills",
    group: "everyday", plan: plan.toFixed(2), actual: actual.toFixed(2), over: over.toFixed(2), noBudget: false, weekly: false, extraToDebt: false, inPlan: true, ...o,
  };
};

const LINES: PictureLine[] = [
  line("Housing", 2300, 2300, { groupName: "Housing & Utilities", group: "bills" }),
  line("Insurance", 610, 610, { groupName: "Insurance & Health", group: "bills" }),
  line("Utilities", 540, 498, { groupName: "Housing & Utilities", group: "bills" }),
  line("Phone", 250, 250, { groupName: "Housing & Utilities", group: "bills" }),
  line("Streaming", 12, 12, { groupName: "Housing & Utilities", group: "bills" }),
  line("Parking", 9, 9, { groupName: "Housing & Utilities", group: "bills" }),
  line("Groceries", 866, 742, { weekly: true }),
  line("Dining", 217, 298, { weekly: true }),
  line("Fun", 130, 142, { weekly: true }),
  line("Store card", 130, 130, { planSource: "debts", sourceKind: "auto_debts", groupName: "Debts", group: "cards" }),
  line("Loan", 620, 620, { planSource: "debts", sourceKind: "auto_debts", groupName: "Debts", group: "cards" }),
  line("Avalanche payment", 1250, 1250, { planSource: "debts", extraToDebt: true, groupName: "Avalanche — Extra to Highest APR", group: "cards" }),
  line("Subscriptions", 60, 55),
  line("Hobby", 40, 75, { planSource: "unbacked" }),
];
const sumPlan = (ls: PictureLine[]) => ls.filter((l) => l.inPlan).reduce((t, l) => t + Math.round(Number(l.plan) * 100), 0) / 100;

const weekDays = (start: string, spends: Array<string | null>, month = "2026-12") =>
  spends.map((spend, i) => {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    const date = d.toISOString().slice(0, 10);
    return { date, inMonth: date.startsWith(month), spend };
  });

const PLAN = sumPlan(LINES);
const PICTURE: Picture = {
  monthStart: "2026-12-01",
  monthEnd: "2026-12-31",
  today: "2026-12-19",
  takeHome: { amount: "9400.00", paychecks: [{ categoryId: "p1", name: "Paycheck one", amount: "6100.00" }, { categoryId: "p2", name: "Paycheck two", amount: "3300.00" }] },
  funnel: {
    takeHome: "9400.00",
    planTotal: PLAN.toFixed(2),
    // The month takes max(plan, paid) per line: Dining, Fun and Hobby are over, so everyday takes 1,441 (not its 1,313 plan).
    leftOver: "2238.00",
    toCardsAndLoans: "2000.00",
    layers: [
      { key: "bills", lineCount: 5, plan: "3721.00", paid: "3679.00", over: "0.00", leftAfter: "5679.00" },
      { key: "minimums", lineCount: 2, plan: "750.00", paid: "750.00", over: "0.00", leftAfter: "4929.00" },
      { key: "everyday", lineCount: 5, plan: "1313.00", paid: "1312.00", over: "128.00", leftAfter: "3488.00" },
      { key: "extra", lineCount: 1, plan: "1250.00", paid: "1250.00", over: "0.00", leftAfter: "2238.00" },
    ],
  },
  lines: LINES,
  calendar: {
    weeklyAmount: "350.00",
    weeks: [
      { start: "2026-11-29", end: "2026-12-05", started: true, complete: true, total: "387.00", target: "350.00", diff: "37.00", days: weekDays("2026-11-29", [null, null, "24.00", "0.00", "61.00", "88.00", "214.00"].map((v, i) => (i < 2 ? "0.00" : v))) },
      { start: "2026-12-06", end: "2026-12-12", started: true, complete: true, total: "515.00", target: "350.00", diff: "165.00", days: weekDays("2026-12-06", ["132.00", "18.00", "0.00", "47.00", "35.00", "96.00", "187.00"]) },
      { start: "2026-12-13", end: "2026-12-19", started: true, complete: false, total: "448.00", target: "350.00", diff: "98.00", days: weekDays("2026-12-13", ["74.00", "12.00", "29.00", "0.00", "52.00", "118.00", "163.00"]) },
      { start: "2026-12-20", end: "2026-12-26", started: false, complete: false, total: null, target: "350.00", diff: null, days: weekDays("2026-12-20", [null, null, null, null, null, null, null]) },
    ],
  },
};

describe("funnel model", () => {
  const m = funnelModel(PICTURE);
  it("states the finding from the figures", () => {
    // Three lines are over plan in the fixture, so the headline says so (the Boxes' own count).
    expect(m.headline).toBe("On pace to end the month with $2,238 left over. Three lines are over plan by $128 so far.");
  });
  const noneOver = { ...PICTURE, lines: LINES.map((l) => ({ ...l, over: "0.00" })) };
  const oneOver = { ...PICTURE, lines: LINES.map((l) => ({ ...l, over: l.name === "Dining" ? "81.00" : "0.00" })) };
  it("⭐ the three headlines: short, left over, even; the over sentence follows when lines are over plan", () => {
    const at = (leftOver: string, pic: Picture = noneOver): Picture => ({ ...pic, funnel: { ...pic.funnel, leftOver } });
    expect(funnelModel(at("-300.00")).headline).toBe("On pace to end the month $300 short.");
    expect(funnelModel(at("2366.00")).headline).toBe("On pace to end the month with $2,366 left over.");
    expect(funnelModel(at("0.00")).headline).toBe("On pace to end the month even.");
    expect(funnelModel(at("2366.00", oneOver)).headline).toBe("On pace to end the month with $2,366 left over. One line is over plan by $81 so far.");
    expect(funnelModel(at("-300.00", PICTURE)).headline).toBe("On pace to end the month $300 short. Three lines are over plan by $128 so far.");
    expect(funnelModel(PICTURE).headline).toBe("On pace to end the month with $2,238 left over. Three lines are over plan by $128 so far.");
  });
  it("⭐ spout words: left over, short; zero reads left over with $0", () => {
    const at = (leftOver: string) => funnelModel({ ...PICTURE, funnel: { ...PICTURE.funnel, leftOver } });
    expect(at("12.00").spoutWords).toBe("left over");
    expect(at("-12.00").spoutWords).toBe("short");
    expect(at("0.00").spoutWords).toBe("left over");
  });
  it("⭐ the over figures shown on the glasses add up to the headline's over total (Boxes' line-by-line figure)", () => {
    const shown = funnelModel(PICTURE).stages.reduce((t, st) => t + Math.round(st.over * 100), 0);
    expect(shown).toBe(overSummary(PICTURE).cents);
    // The layers carry the line-by-line over: everyday 128 (nothing is netted against its lines under plan).
    expect(PICTURE.funnel.layers.reduce((t, l) => t + Math.round(Number(l.over) * 100), 0)).toBe(overSummary(PICTURE).cents);
  });
  it("⭐ the chain foots to the spout, and the glass figures read from it", () => {
    const stages = funnelModel(PICTURE).stages;
    expect(stages.map((x) => x.leftAfter)).toEqual([5679, 4929, 3488, 2238]);
    expect(stages[stages.length - 1]!.leftAfter).toBe(funnelModel(PICTURE).leftOver);
    expect(stages[2]!.rightFigure).toBe("Over by $128");
    expect(stages[3]!.rightFigure).toBe("$2,238 left after");
  });
  it("⭐ an ended month reads 'Ended the month ...' and the over sentence drops 'so far'", () => {
    const end = (leftOver: string, pic: Picture = noneOver): Picture => ({ ...pic, today: "2027-01-05", funnel: { ...pic.funnel, leftOver } });
    expect(funnelModel(end("-300.00")).headline).toBe("Ended the month $300 short.");
    expect(funnelModel(end("2366.00")).headline).toBe("Ended the month with $2,366 left over.");
    expect(funnelModel(end("0.00")).headline).toBe("Ended the month even.");
    expect(funnelModel(end("2238.00", PICTURE)).headline).toBe("Ended the month with $2,238 left over. Three lines are over plan by $128.");
    // nothing in an ended month is "so far": the glass sub-lines drop it too, and the model says the month has ended
    const done = funnelModel(end("2238.00", PICTURE));
    expect(done.ended).toBe(true);
    expect(done.stages.map((x) => x.rightSub).join(" ")).not.toContain("so far");
    expect(funnelModel(PICTURE).ended).toBe(false);
    expect(funnelModel(PICTURE).stages.every((x) => x.rightSub.endsWith("so far"))).toBe(true);
    // the footer's word is the spout's word: forty cents short rounds to "even", and the footer never says "$0 short"
    expect(funnelModel(end("-0.40")).spoutWords).toBe("left over");
    // the last day itself is still the month
    expect(funnelModel({ ...PICTURE, today: "2026-12-31" }).headline).toContain("On pace to end the month");
  });
  it("⭐ whole dollars decide the words: a figure that rounds to $0 is 'even'", () => {
    const at = (leftOver: string) => funnelModel({ ...noneOver, funnel: { ...noneOver.funnel, leftOver } });
    expect(at("0.40").headline).toBe("On pace to end the month even.");
    expect(at("-0.40").headline).toBe("On pace to end the month even.");
    expect(at("-0.40").spoutWords).toBe("left over");
    expect(at("-0.60").headline).toBe("On pace to end the month $1 short.");
    expect(at("0.60").headline).toBe("On pace to end the month with $1 left over.");
  });
  it("⭐ a chain below zero reads 'short after', never a minus; Over by keeps priority; the table says Short after", () => {
    const layers = PICTURE.funnel.layers.map((l) => (l.key === "everyday" ? { ...l, leftAfter: "-300.00", over: "0.00" } : l.key === "bills" ? { ...l, over: "40.00" } : l));
    const pic: Picture = { ...PICTURE, funnel: { ...PICTURE.funnel, layers } };
    const st = funnelModel(pic).stages;
    expect(st[2]!.rightFigure).toBe("$300 short after");
    expect(st[2]!.afterWords).toBe("$300 short after");
    expect(st[0]!.rightFigure).toBe("Over by $40");
    expect(st[1]!.rightFigure).toBe("$4,929 left after");
    expect(st.map((x) => x.rightFigure).join(" ")).not.toMatch(/[-\u2212]/);
  });
  it("⭐ the Boxes and the Funnel give the same N and Z from the same lines", () => {
    for (const pic of [noneOver, oneOver, PICTURE]) {
      const { count, cents } = overSummary(pic);
      expect(boxesHeadline(pic).overCount).toBe(count);
      expect(boxesHeadline(pic).overC).toBe(cents);
      const f = funnelModel(pic).headline;
      const b = boxesHeadline(pic).headline;
      if (count === 0) continue;
      expect(f).toContain(overSentence(count, cents, "plan")!);
      expect(b).toBe(overSentence(count, cents, "plan"));
    }
  });
  it("⭐ the layer is called Everyday, and its plan and paid are Budget's Everyday group (weekly and hand-made lines together)", () => {
    const st = funnelModel(PICTURE).stages.find((x) => x.key === "everyday")!;
    expect(st.name).toBe("Everyday");
    const ev = LINES.filter((l) => l.group === "everyday");
    expect(Math.round(st.plan * 100)).toBe(ev.reduce((t, l) => t + Math.round(Number(l.plan) * 100), 0));
    expect(Math.round(st.paid * 100)).toBe(ev.reduce((t, l) => t + Math.round(Number(l.actual) * 100), 0));
  });
  it("four stages in order, the liquid level is paid over plan, shares are of take-home", () => {
    expect(m.stages.map((s) => s.name)).toEqual(["Bills", "Card and loan minimums", "Everyday", "Extra debt payment"]);
    expect(m.stages[0]!.level).toBeCloseTo(3679 / 3721, 6);
    expect(m.stages[3]!.level).toBe(1);
    expect(m.stages[0]!.share).toBe("40% of take-home");
    expect(m.stages[0]!.rightFigure).toBe("$5,679 left after");
    expect(m.stages[0]!.rightSub).toBe("paid $3,679 so far");
  });
  it("an over layer says Over by, a $0 plan holds no liquid", () => {
    const over = funnelModel({ ...PICTURE, funnel: { ...PICTURE.funnel, layers: PICTURE.funnel.layers.map((l) => (l.key === "everyday" ? { ...l, paid: "1400.00", over: "87.00" } : l.key === "extra" ? { ...l, plan: "0.00", paid: "0.00" } : l)) } });
    expect(over.stages[2]!.rightFigure).toBe("Over by $87");
    expect(over.stages[2]!.level).toBe(1);
    // An empty layer (no plan, nothing paid) is not drawn at all.
    expect(over.stages.map((x) => x.key)).not.toContain("extra");
  });
});

describe("river model", () => {
  const m = riverModel(PICTURE);
  it("foots: paychecks in = the pool = the groups = the end nodes", () => {
    const inC = m.sources.reduce((t, n) => t + n.cents, 0);
    expect(inC).toBe(940000);
    expect(m.pool.cents).toBe(940000);
    expect(m.groups.reduce((t, n) => t + n.cents, 0)).toBe(940000);
    expect(m.ends.reduce((t, n) => t + n.cents, 0)).toBe(940000);
    expect(m.foots).toBe(true);
  });
  it("groups sum to their lines; every expense line flows (a hand-made, non-weekly Everyday line is in Everyday)", () => {
    for (const g of m.rows) expect(g.lines.reduce((t, l) => t + l.cents, 0)).toBe(g.name === "Not planned" ? 0 : g.cents);
    expect(m.rows.find((r) => r.name === "Everyday")!.lines.map((l) => l.name)).toEqual(expect.arrayContaining(["Hobby", "Subscriptions", "Groceries"]));
    // The groups' plans add up to the header's plan: every line's plan, to the cent.
    expect(m.planCents).toBe(LINES.reduce((t, l) => t + Math.round(Number(l.plan) * 100), 0));
    expect(m.planCents).toBe(Math.round(PLAN * 100));
  });
  it("uses the app's own groups, and minimums and extra both end in ONE Cards and loans node", () => {
    expect(m.groups.map((g) => g.name)).toEqual(["Bills", "Everyday", "Card and loan minimums", "Extra debt payment", "Not planned"]);
    const cards = m.ends.filter((n) => n.name === "Cards and loans");
    expect(cards).toHaveLength(1);
    expect(cards[0]!.cents).toBe(75000 + 125000);
    expect(m.headline).toBe("$2,000 of every $9,400 flows to cards and loans");
  });
  it("⭐ each funnel layer's plan is the river group of the same name, to the cent", () => {
    const f = funnelModel(PICTURE);
    for (const st of f.stages) {
      const g = m.groups.find((x) => x.name === st.name);
      expect(g, st.name).toBeTruthy();
      expect(Math.round(st.plan * 100)).toBe(g!.cents);
    }
    // and every river group (bar Not planned) is a funnel layer
    expect(m.groups.filter((g) => g.name !== "Not planned").map((g) => g.name).sort()).toEqual(f.stages.map((x) => x.name).sort());
  });
  it("small lines fold into Other in <group>, and no two end labels sit closer than a label slot", () => {
    const other = m.ends.find((n) => n.name === "Other in bills");
    expect(other?.folded).toEqual(expect.arrayContaining(["Streaming", "Parking"]));
    const ys = m.ends.map((n) => n.y + n.h / 2).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i += 1) expect(ys[i]! - ys[i - 1]!).toBeGreaterThanOrEqual(15);
    expect(LABEL_SLOT).toBeGreaterThanOrEqual(15);
  });
  it("every link's thickness is its own share, and a link ends inside its node", () => {
    for (const l of m.links) expect(l.h).toBeGreaterThan(0);
    const byId = new Map([...m.sources, m.pool, ...m.groups, ...m.ends].map((n) => [n.id, n]));
    for (const l of m.links) {
      const a = byId.get(l.from)!;
      const b = byId.get(l.to)!;
      expect(l.y0).toBeGreaterThanOrEqual(a.y - 0.01);
      expect(l.y1).toBeGreaterThanOrEqual(b.y - 0.01);
    }
  });
  it("a plan past take-home still foots (the shortfall is its own source)", () => {
    const tight = riverModel({ ...PICTURE, takeHome: { amount: "6000.00", paychecks: [{ categoryId: "p1", name: "Paycheck one", amount: "6000.00" }] } });
    expect(tight.shortCents).toBeGreaterThan(0);
    expect(tight.foots).toBe(true);
    expect(tight.ends.find((n) => n.name === "Not planned")).toBeUndefined();
  });
});

describe("boxes", () => {
  const items = boxItems(PICTURE);
  it("one box per line with spending, biggest first; the headline counts the lines over plan", () => {
    expect(items[0]!.name).toBe("Housing");
    const head = boxesHeadline(PICTURE);
    // Dining over by 81, Fun over by 12, Hobby (no plan in the picture, plan 40) over by 35
    expect(head.headline).toBe("Three lines are over plan by $128 so far");
    expect(boxesHeadline({ ...PICTURE, lines: LINES.map((l) => ({ ...l, over: "0.00" })) }).headline).toBe("Every line is on plan so far");
  });
  it("tile the whole area with no overlap", () => {
    const W = 1000;
    const H = 460;
    const r = squarify(items, W, H);
    expect(r.reduce((t, b) => t + b.w * b.h, 0)).toBeCloseTo(W * H, 3);
    for (let i = 0; i < r.length; i += 1) for (let j = i + 1; j < r.length; j += 1) {
      const a = r[i]!;
      const b = r[j]!;
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(ox > 0.01 && oy > 0.01).toBe(false);
    }
    for (const b of r) expect(b.w * b.h / (W * H)).toBeCloseTo(b.spentC / items.reduce((t, x) => t + x.spentC, 0), 6);
  });
  it("⭐ fitName: whole, else cut at a word with …, never ending on a mark, else nothing", () => {
    const ch = 7.4;
    expect(fitName("Gas", 100, ch)).toBe("Gas");
    expect(fitName("Gas, Electric and Water", 60, ch)).toBe("Gas…");
    expect(fitName("Blue, Green", 50, ch)).toBe("Blue…");
    expect(fitName("Home Maintenance & Warranty", 120, ch)).toBe("Home…");
    expect(fitName("Home Maintenance & Warranty", 160, ch)).toBe("Home Maintenance…");
    // a cut never ends on punctuation, wherever it falls
    for (let room = 10; room < 200; room += 3) {
      for (const n of ["Gas, Electric and Water", "Home Maintenance & Warranty", "Kids - Sports, Camps", "Pets (Vet, Food) Care"]) {
        const f = fitName(n, room, ch);
        if (f !== null) {
          expect(/[,;:.\-–—&/+(\[]…?$/u.test(f), `${n} @ ${room}: ${f}`).toBe(false);
          expect(f.length * ch).toBeLessThanOrEqual(room);
          expect(f === n || f.endsWith("…")).toBe(true);
        }
      }
    }
    // too small even for the first word and the ellipsis
    expect(fitName("Groceries and more", 30, ch)).toBeNull();
    expect(fitName("Groceries", 30, ch)).toBeNull();
  });
  it("⭐ a box too small for its name prints nothing, and never a lone figure; the hover label still carries both", () => {
    const over = { id: "x", name: "Blue Cross premium", spentC: 20000, planC: 10000, overC: 10000, noBudget: false };
    for (const w of [20, 40, 60, 80, 120]) for (const h of [20, 40, 70, 120]) {
      const t = boxText(over, w, h);
      if (t.name === null) {
        expect(t.amount, `${w}x${h}`).toBeNull();
        expect(t.over, `${w}x${h}`).toBeNull();
      } else {
        expect(/[,;:.\-–—&/+(\[]$/u.test(t.name)).toBe(false);
      }
    }
    // every real layout: a figure only ever appears with a name
    for (const b of boxLayout(PICTURE, 420, 180)) if (b.text.name === null) { expect(b.text.over).toBeNull(); expect(b.text.amount).toBeNull(); }
  });
  it("text rules: the name shortens to its first word, then drops, and an over box says Over by when it has room", () => {
    const it = { id: "x", name: "Dining and coffee", spentC: 29800, planC: 21700, overC: 8100, noBudget: false };
    expect(boxText(it, 400, 300).name).toBe("Dining and coffee");
    expect(boxText(it, 400, 300).over).toBe("Over by $81");
    expect(boxText(it, 100, 100).name).toBe("Dining…");
    expect(boxText(it, 100, 100).over).toBe("+$81");
    expect(boxText(it, 40, 100).name).toBeNull();
    expect(boxText(it, 200, 30).amount).toBeNull();
    expect(boxLayout(PICTURE, 900, 400).every((b) => b.w > 0 && b.h > 0)).toBe(true);
  });
});

describe("calendar model", () => {
  const m = calendarModel(PICTURE);
  it("weeks run Sun to Sat, future days carry no amount, today is marked", () => {
    expect(m.weeks[0]!.days[0]!.dow).toBe(0);
    expect(m.weeks[2]!.days[6]!.today).toBe(true);
    expect(m.weeks[3]!.days.every((d) => d.future && d.spendC === null)).toBe(true);
  });
  it("five shades from the household's weekly amount: $350 a week = steps of $50", () => {
    expect(unitOf(35000)).toBe(50);
    expect(unitOf(null)).toBe(50);
    expect([0, 4900, 5000, 9999, 10000, 14999, 15000].map((c) => stepOf(c, 50))).toEqual([0, 1, 2, 2, 3, 3, 4]);
    expect(m.legend).toEqual(["$0", "Under $50", "$50 to $99", "$100 to $149", "$150 and up"]);
  });
  it("the headline names the weekday that carries the most; too little data says so plainly", () => {
    expect(m.headline).toBe("Saturdays carry 42% of December’s weekly spending so far");
    const thin = calendarModel({ ...PICTURE, calendar: { ...PICTURE.calendar, weeks: PICTURE.calendar.weeks.slice(3) } });
    expect(thin.headline).toBe("Nothing spent on weekly lines so far in December");
  });
  it("week words", () => {
    expect(weekWords("2026-11-29", "2026-12-05")).toBe("Nov 29 to Dec 5");
    expect(weekWords("2026-12-06", "2026-12-12")).toBe("Dec 6 to 12");
  });
});

describe("river left gutter", () => {
  const src = (names: string[]) => names.map((name, i) => ({ id: `src-${i}`, name, cents: 330000 }));
  it("⭐ is sized from the longest left name, nothing is shortened, and every line fits inside the gutter", () => {
    for (const names of [["Pay"], ["Morgan's paycheck (Sample)", "Second job", "Side work"], ["Quite a very long made-up paycheck name here (Sample)"], ["Averyveryverylongsingleworddeposit1234567"]]) {
      const { gutter, lines } = riverGutter(src(names));
      for (const [i, n] of names.entries()) {
        const ls = lines.get(`src-${i}`)!;
        expect(ls.join(" ")).toBe(n);
        expect(ls.every((l) => !l.includes("…"))).toBe(true);
        for (const l of ls) expect(labelPx(l) + 14).toBeLessThanOrEqual(gutter);
      }
    }
  });
  it("a name that would pass the cap wraps onto two lines; a short one stays on one", () => {
    expect(wrapName("Morgan's paycheck (Sample)")).toEqual(["Morgan's paycheck", "(Sample)"]);
    const { gutter, lines } = riverGutter(src(["Quite a very long made-up paycheck name here (Sample)"]));
    expect(lines.get("src-0")!.length).toBe(2);
    expect(gutter).toBeLessThanOrEqual(GUTTER_MAX + 20);
    expect(riverGutter(src(["Pay"])).lines.get("src-0")).toEqual(["Pay"]);
  });
});

describe("empty and no-plan layers", () => {
  const withLayer = (key: string, patch: Partial<Picture["funnel"]["layers"][number]>): Picture => ({
    ...PICTURE,
    funnel: { ...PICTURE.funnel, layers: PICTURE.funnel.layers.map((l) => (l.key === key ? { ...l, ...patch } : l)) },
  });
  // What the server sends when the everyday layer is empty: the chain after it is 1,313 higher.
  const chainWithoutEveryday = (pic: Picture): Picture => ({
    ...pic,
    funnel: { ...pic.funnel, layers: pic.funnel.layers.map((l) => (l.key === "extra" ? { ...l, leftAfter: "3679.00" } : l)) },
  });
  const emptyEveryday = withLayer("everyday", { lineCount: 0, plan: "0.00", paid: "0.00", over: "0.00", leftAfter: "4929.00" });
  it("all four layers present: four glasses and the sub-line says four", () => {
    const m = funnelModel(PICTURE);
    expect(m.stages).toHaveLength(4);
    expect(m.description).toContain("in four layers");
  });
  it("⭐ a layer with no plan and nothing paid is not drawn; the rest keep their own left-after; the sub-line counts what is drawn", () => {
    const m = funnelModel(chainWithoutEveryday(emptyEveryday));
    expect(m.stages.map((s) => s.name)).toEqual(["Bills", "Card and loan minimums", "Extra debt payment"]);
    expect(m.description).toContain("in three layers");
    expect(m.stages.map((s) => s.leftAfter)).toEqual([5679, 4929, 3679]);
    expect(m.stages.every((s) => s.plan > 0)).toBe(true);
  });
  it("⭐ a layer with no plan but spending IS drawn: full, over, 'No plan · paid $X so far'", () => {
    const m = funnelModel(withLayer("everyday", { lineCount: 1, plan: "0.00", paid: "50.00", over: "50.00" }));
    const st = m.stages.find((s) => s.key === "everyday")!;
    expect(m.stages).toHaveLength(4);
    expect(st.noPlan).toBe(true);
    expect(st.level).toBe(1);
    expect(st.shown).toBe(50);
    expect(st.rightFigure).toBe("Over by $50");
    expect(st.rightSub).toBe("No plan · paid $50 so far");
  });
  it("⭐ the river legend lists exactly the groups drawn (plus the paychecks colour), never an empty group", () => {
    const noEveryday = { ...PICTURE, lines: LINES.filter((l) => l.group !== "everyday") };
    const m = riverModel(noEveryday);
    expect(m.groups.map((g) => g.name)).not.toContain("Everyday");
    const names = riverLegend(m).map((e) => e.name);
    expect(names).toEqual([...m.groups.filter((g) => g.name !== "Not planned").map((g) => g.name), "Paychecks and not planned"]);
    expect(names).not.toContain("Everyday");
    expect(riverLegend(riverModel(PICTURE)).map((e) => e.name)).toContain("Everyday");
  });
});
