// (Watch W7) THE SUNDAY WEEK REVIEW, end to end on a made-up household: the figures the job stores, the wins the data
// shows (and none it does not), the texts (volume, quiet hours, never twice, its own kind), no Plaid call, and the
// route the page reads.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import express from "express";
import { createServer, type Server } from "node:http";
import { and, eq } from "drizzle-orm";
import { db, householdMembersTable, recapDeliveriesTable, recapSettingsTable, watchWeekReviewsTable } from "@workspace/db";
import { pinEnv } from "./_helpers/aiEnv";
import { seedReviewHousehold, wipeReviewHousehold, REVIEW_LINES, type ReviewSeed } from "./_helpers/watchReviewSeed";
import { verifyMember } from "./_helpers/watchTextsFixtures";

pinEnv({ SMS_PROVIDER: "fake", SMS_DAILY_SEND_CAP: "10000", SMS_WEBHOOK_BASE_URL: undefined, NODE_ENV: "test" });

const plaidCalls: string[] = [];
vi.mock("../lib/plaid", async (orig) => {
  const actual = await orig<typeof import("../lib/plaid")>();
  return {
    ...actual,
    plaid: () => {
      plaidCalls.push("plaid()");
      throw new Error("the week review must never call Plaid");
    },
  };
});

let CURRENT_HH = "";
let CURRENT_OWNER = "";
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = CURRENT_OWNER;
    req.actualUserId = CURRENT_OWNER;
    req.householdId = CURRENT_HH;
    req.householdOwnerId = CURRENT_OWNER;
    next();
  },
}));

// The ranked fixes need learned baselines; the review reads the top row, so the test supplies one made-up row.
const fixes = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("../monitor/learn/fixes", async (orig) => {
  const actual = await orig<typeof import("../monitor/learn/fixes")>();
  return { ...actual, loadRankedFixes: vi.fn(async () => ({ debtFreeMonth: "2029-01", skipped: null, fixes: fixes.rows })) };
});

import { runWeekReview } from "../lib/watch/weekReviewRun";
import { handleWatchReview, watchReviewSendOptions } from "../jobs/handlers/watchReview";
import { latestWeekReview, loadWeekReviewFacts } from "../lib/watch/weekReview";
import { sentSms, _resetFakeSmsForTests } from "../lib/sms/fake";
import { _resetSmsProviderForTests } from "../lib/sms";
import { reviewText } from "../lib/watch/reviewWords";
import watchReviewRouter from "../routes/watchReview";

const OWNER = `wk-${process.pid}-${randomUUID().slice(0, 8)}`;
const SPOUSE = `${OWNER}-s`;
let S: ReviewSeed;
const PHONE_A = "+15555550141";
const PHONE_B = "+15555550142";

/** The instant that is Sunday 18:00 on the household clock, the day after this seed's last full week. */
function sundayEvening(weekEnd: string): Date {
  for (const off of ["-06:00", "-05:00"]) {
    const d = new Date(`${new Date(Date.parse(`${weekEnd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)}T18:00:00${off}`);
    const local = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", hourCycle: "h23" }).format(d);
    if (local === "18") return d;
  }
  throw new Error("no Sunday 18:00");
}

beforeAll(async () => {
  S = await seedReviewHousehold(OWNER);
  CURRENT_HH = S.householdId;
  CURRENT_OWNER = OWNER;
  await db.insert(householdMembersTable).values({ userId: SPOUSE, householdId: S.householdId, role: "member" }).onConflictDoNothing();
});
afterAll(async () => {
  await wipeReviewHousehold(S);
});
beforeEach(async () => {
  _resetFakeSmsForTests();
  _resetSmsProviderForTests();
  plaidCalls.length = 0;
  fixes.rows = [{ id: "repeat_charge:abc", kind: "repeat_charge", name: "Streamly", monthly: 18, daysSooner: 31, monthsSooner: 1, getsOutOfDebt: false, interestSaved: 54, debtFreeMonth: "2028-12" }];
  await db.delete(watchWeekReviewsTable).where(eq(watchWeekReviewsTable.householdId, S.householdId));
  await db.delete(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, S.householdId));
  await db.delete(recapSettingsTable).where(eq(recapSettingsTable.householdId, S.householdId));
});

const reviewDeliveries = () => db.select().from(recapDeliveriesTable).where(and(eq(recapDeliveriesTable.householdId, S.householdId), eq(recapDeliveriesTable.kind, "review")));

describe("the figures", () => {
  it("each weekly line's spent against its amount, the total, the debt, and only the wins the data shows", async () => {
    const f = await loadWeekReviewFacts(S.householdId, OWNER, S.weekStart, S.today);
    expect(f.lines.map((l) => [l.name, l.amountCents, l.spentCents])).toEqual(
      REVIEW_LINES.map((l) => [l.name, l.amount * 100, l.spent * 100]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    expect(f.total).toEqual({ spentCents: 27100, amountCents: 27000 });
    expect(f.transactionCount).toBe(5);
    expect(f.debt).toEqual({ endCents: 1_130_000, startCents: 1_200_000, changeCents: 70_000, paidCents: 35_000 });
    // Gas is $1 over and the week is $1 over: neither is a win. Fun is exactly at its amount: it is.
    expect(f.wins).toEqual([
      { kind: "debt_down", cents: 70_000 },
      { kind: "line_under", names: expect.arrayContaining(["Groceries", "Fun", "Home"]) },
    ]);
    const under = f.wins.find((w) => w.kind === "line_under") as { names: string[] };
    expect(under.names).toHaveLength(3);
    expect(under.names).not.toContain("Gas");
    expect(under.names).not.toContain("Dining");
    expect(f.plan).toMatchObject({ name: "Streamly", monthlyCents: 1800, daysSooner: 31, monthsSooner: 1 });
  });

  it("D7: a rent purchase is not a weekly-line purchase: a week with only that has no spending win and no streak", async () => {
    const O = `${OWNER}-rent`;
    const T = await seedReviewHousehold(O, { lines: REVIEW_LINES.map((l) => ({ ...l, spent: 0 })), debtFalls: false });
    try {
      const { db: d, transactionsTable, budgetCategoriesTable } = await import("@workspace/db");
      const { addDaysISO } = await import("../lib/householdClock");
      const { createdAtStartOfHouseholdDay } = await import("./_helpers/ledgerCreatedAt");
      const [rent] = await d.insert(budgetCategoriesTable).values({ userId: O, householdId: T.householdId, name: "Rent", kind: "expense", sourceKind: "manual", groupName: "Bills", sortOrder: 30 }).returning({ id: budgetCategoriesTable.id });
      const on = addDaysISO(T.weekStart, 2);
      await d.insert(transactionsTable).values({ userId: O, householdId: T.householdId, occurredOn: on, createdAt: createdAtStartOfHouseholdDay(on), description: "Harbor Rent", amount: "-1100.00", categoryId: rent!.id, account: "checking", plaidAccountId: T.accountId, source: "plaid" });
      const f = await loadWeekReviewFacts(T.householdId, O, T.weekStart, T.today);
      expect(f.transactionCount).toBe(0);
      expect(f.wins.map((w) => w.kind)).not.toContain("week_under");
      expect(f.wins.map((w) => w.kind)).not.toContain("streak");
      expect(f.wins.map((w) => w.kind)).not.toContain("line_under");
    } finally {
      await wipeReviewHousehold(T);
    }
  });

  it("D6: a loan added to the app during the week is not 'debt higher': the loader compares the debts present on both days", async () => {
    const O = `${OWNER}-newloan`;
    const T = await seedReviewHousehold(O);
    try {
      const { db: d, householdMetricsDailyTable } = await import("@workspace/db");
      // Two of the three debts were summed on the Saturday before; all three are summed on the week's last day.
      const [last] = await d.select().from(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, T.householdId), eq(householdMetricsDailyTable.asOf, T.weekEnd)));
      const m = last!.metrics as { watch: { debtIds: string[]; debtOwing: string[] } };
      const before = (await d.select().from(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, T.householdId), eq(householdMetricsDailyTable.asOf, (await import("../lib/householdClock")).addDaysISO(T.weekStart, -1)))))[0]!;
      const bm = before.metrics as { watch: { debtIds: string[]; debtOwing: string[] } };
      const two = m.watch.debtIds.slice(0, 2);
      await d.update(householdMetricsDailyTable).set({ metrics: { ...bm, watch: { debtIds: two, debtOwing: two } } }).where(eq(householdMetricsDailyTable.id, before.id));
      const f = await loadWeekReviewFacts(T.householdId, O, T.weekStart, T.today);
      expect(f.debt.changeCents).toBeNull();
      expect(f.debt.setChanged).toBe(true);
      expect(f.wins.map((w) => w.kind)).not.toContain("debt_down");
      expect(f.debt.paidCents).toBe(35_000);
      expect(reviewText(f, { tone: "blunt" })).not.toMatch(/higher|lower/);
    } finally {
      await wipeReviewHousehold(T);
    }
  });

  it("no win is stated when the data shows none", async () => {
    const lines = REVIEW_LINES.map((l) => ({ ...l, spent: l.amount + 1 }));
    const O = `${OWNER}-none`;
    const T = await seedReviewHousehold(O, { lines, debtFalls: false });
    try {
      const f = await loadWeekReviewFacts(T.householdId, O, T.weekStart, T.today);
      expect(f.wins).toEqual([]);
      for (const tone of ["blunt", "snarky", "plain"]) {
        const text = reviewText(f, { tone });
        expect(text).toMatch(/no wins/i);
        expect(text).not.toMatch(/Wins?:|at or under|in a row|finished under/);
        for (const l of lines) expect(text).not.toMatch(new RegExp(`${l.name}[^.]*(at or under|under)`));
      }
    } finally {
      await wipeReviewHousehold(T);
    }
  });

  it("two weeks in a row under is a streak; one is not", async () => {
    const O = `${OWNER}-streak`;
    const lines = REVIEW_LINES.map((l) => ({ ...l, spent: l.amount - 5 }));
    const T = await seedReviewHousehold(O, { lines });
    try {
      const f1 = await loadWeekReviewFacts(T.householdId, O, T.weekStart, T.today);
      expect(f1.total!.spentCents).toBeLessThanOrEqual(f1.total!.amountCents);
      expect(f1.wins.map((w) => w.kind)).toContain("week_under");
      expect(f1.wins.map((w) => w.kind)).not.toContain("streak");
      // The week before is under too (one purchase, well inside the amount).
      const { addDaysISO } = await import("../lib/householdClock");
      const { db: d, transactionsTable } = await import("@workspace/db");
      const { createdAtStartOfHouseholdDay } = await import("./_helpers/ledgerCreatedAt");
      const on = addDaysISO(T.weekStart, -5);
      await d.insert(transactionsTable).values({ userId: O, householdId: T.householdId, occurredOn: on, createdAt: createdAtStartOfHouseholdDay(on), description: "Harbor Groceries", amount: "-20.00", categoryId: T.cat.groceries!, account: "checking", plaidAccountId: T.accountId, source: "plaid" });
      const f2 = await loadWeekReviewFacts(T.householdId, O, T.weekStart, T.today);
      expect(f2.wins).toContainEqual({ kind: "streak", weeks: 2 });
    } finally {
      await wipeReviewHousehold(T);
    }
  });
});

describe("the Sunday job", () => {
  it("stores the review once and texts a verified All-volume member once, as its own kind, with no Plaid call", async () => {
    await verifyMember(S.householdId, OWNER, PHONE_A, { volume: "all", tone: "blunt" });
    const now = sundayEvening(S.weekEnd);
    const r1 = await runWeekReview(S.householdId, now);
    expect(r1).toMatchObject({ weekStart: S.weekStart, created: true, sent: 1 });
    const r2 = await runWeekReview(S.householdId, now);
    expect(r2).toMatchObject({ created: false, sent: 0 });
    const rows = await reviewDeliveries();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "review", userId: OWNER, toE164: PHONE_A });
    expect(rows[0]!.body!.length).toBeLessThanOrEqual(300);
    expect(sentSms.filter((m) => m.to === PHONE_A)).toHaveLength(1);
    expect(await db.select().from(watchWeekReviewsTable).where(eq(watchWeekReviewsTable.householdId, S.householdId))).toHaveLength(1);
    expect(plaidCalls).toEqual([]);
  });

  it("a retried fan-out job and a second week-key run text no one twice", async () => {
    await verifyMember(S.householdId, OWNER, PHONE_A, { volume: "all" });
    const now = sundayEvening(S.weekEnd);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    try {
      await handleWatchReview([{ id: "1", name: "watch.review", data: { householdId: S.householdId } } as never]);
      await handleWatchReview([{ id: "2", name: "watch.review", data: { householdId: S.householdId } } as never]);
      expect(watchReviewSendOptions(S.householdId, now).singletonKey).toBe(`watchreview:${S.householdId}:${S.weekStart}`);
    } finally {
      vi.useRealTimers();
    }
    expect(await reviewDeliveries()).toHaveLength(1);
  });

  it("respects volume: Morning only is not texted, All is", async () => {
    await verifyMember(S.householdId, OWNER, PHONE_A, { volume: "morning" });
    await verifyMember(S.householdId, SPOUSE, PHONE_B, { volume: "all" });
    const r = await runWeekReview(S.householdId, sundayEvening(S.weekEnd));
    expect(r!.sent).toBe(1);
    const rows = await reviewDeliveries();
    expect(rows.map((x) => x.userId)).toEqual([SPOUSE]);
  });

  it("respects quiet hours: a member inside theirs is not texted; one outside is", async () => {
    await verifyMember(S.householdId, OWNER, PHONE_A, { volume: "all", quietStart: "17:00", quietEnd: "21:00" });
    await verifyMember(S.householdId, SPOUSE, PHONE_B, { volume: "all", quietStart: "22:00", quietEnd: "07:00" });
    const r = await runWeekReview(S.householdId, sundayEvening(S.weekEnd));
    expect(r!.sent).toBe(1);
    expect((await reviewDeliveries()).map((x) => x.userId)).toEqual([SPOUSE]);
  });

  it("does not text an unverified member or one who stopped", async () => {
    await verifyMember(S.householdId, OWNER, PHONE_A, { volume: "all", optedOutAt: new Date() });
    await verifyMember(S.householdId, SPOUSE, PHONE_B, { volume: "all", verifiedAt: null });
    const r = await runWeekReview(S.householdId, sundayEvening(S.weekEnd));
    expect(r!.sent).toBe(0);
    expect(await reviewDeliveries()).toHaveLength(0);
    // The review itself is still stored for the page.
    expect((await latestWeekReview(S.householdId))?.weekStart).toBe(S.weekStart);
  });

  it("a member with alerts AND the morning text both off is not texted; either one on is enough", async () => {
    await verifyMember(S.householdId, OWNER, PHONE_A, { volume: "all", alertsOn: false, morningOn: false });
    await verifyMember(S.householdId, SPOUSE, PHONE_B, { volume: "all", alertsOn: false, morningOn: true });
    const r = await runWeekReview(S.householdId, sundayEvening(S.weekEnd));
    expect(r!.sent).toBe(1);
    expect((await reviewDeliveries()).map((x) => x.userId)).toEqual([SPOUSE]);
  });

  it("opens with the member's greeting and signs 'H2, for <sender name>', like the morning text; at most 300 characters", async () => {
    await verifyMember(S.householdId, OWNER, PHONE_A, { volume: "all", greeting: "Sunday, Alex.", senderName: "Sam" });
    await verifyMember(S.householdId, SPOUSE, PHONE_B, { volume: "all", greeting: "g".repeat(80), senderName: "s".repeat(40) });
    await runWeekReview(S.householdId, sundayEvening(S.weekEnd));
    const by = new Map((await reviewDeliveries()).map((x) => [x.userId, x.body!]));
    const a = by.get(OWNER)!.split("\n");
    expect(a[0]).toBe("Sunday, Alex.");
    expect(a.at(-1)).toBe("H2, for Sam");
    const b = by.get(SPOUSE)!;
    expect(b.startsWith("g".repeat(80) + "\n")).toBe(true);
    expect(b.endsWith("H2, for " + "s".repeat(40))).toBe(true);
    for (const body of by.values()) expect(body.length).toBeLessThanOrEqual(300);
  });

  it("each member gets their own tone", async () => {
    await verifyMember(S.householdId, OWNER, PHONE_A, { volume: "all", tone: "blunt" });
    await verifyMember(S.householdId, SPOUSE, PHONE_B, { volume: "all", tone: "snarky" });
    await runWeekReview(S.householdId, sundayEvening(S.weekEnd));
    const by = new Map((await reviewDeliveries()).map((x) => [x.userId, x.body!]));
    expect(by.get(OWNER)).toMatch(/^Last week: \$271 of \$270\. \$1 over\.\n/);
    expect(by.get(SPOUSE)).toContain("The card had a great week.");
  });
});

describe("the page's route", () => {
  let server: Server;
  let baseUrl = "";
  beforeAll(async () => {
    const a = express();
    a.use(watchReviewRouter);
    await new Promise<void>((resolve) => {
      server = createServer(a).listen(0, () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
        resolve();
      });
    });
  });
  afterAll(() => {
    server.close();
  });
  const getReview = async () => ({ body: (await (await fetch(`${baseUrl}/watch/review`)).json()) as { review: any } });
  it("is null until a review exists, then the last review in dollars", async () => {
    expect((await getReview()).body).toEqual({ review: null });
    await runWeekReview(S.householdId, sundayEvening(S.weekEnd));
    const body = (await getReview()).body.review;
    expect(body).toMatchObject({ weekStart: S.weekStart, weekEnd: S.weekEnd, total: { spent: 271, amount: 270 }, debtChange: 700, debtPaid: 350 });
    expect(body.lines).toHaveLength(5);
    expect(body.plan).toMatchObject({ name: "Streamly", monthly: 18, daysSooner: 31, monthsSooner: 1 });
    expect(body.wins.map((w: { kind: string }) => w.kind)).toEqual(["debt_down", "line_under"]);
  });
  it("never shows another household's review", async () => {
    await runWeekReview(S.householdId, sundayEvening(S.weekEnd));
    CURRENT_HH = randomUUID();
    try {
      expect((await getReview()).body).toEqual({ review: null });
    } finally {
      CURRENT_HH = S.householdId;
    }
  });
});
