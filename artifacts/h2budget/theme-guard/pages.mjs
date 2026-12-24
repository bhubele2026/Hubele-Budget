// The pages the theme guard walks, each with a selector that appears only once
// the page's real content has rendered (from the invented household in api/).
export const PAGES = [
  { id: "home", path: "/home", ready: ['[data-testid="overview-checking-value"]', '[data-testid="overview-forecast-line"]', '[data-testid="overview-cards-owed"]', '[data-testid="overview-over-list"]', '[data-testid="pay-friday-row"]'] },
  { id: "banking", path: "/banking#needs-you", ready: ['[data-testid="br-summary"]', '[data-testid="ny-items"]', '[data-testid="ny-autodone"]'] },
  // Banking's Details opened (a link that names a pill opens it): the proposed fixes, the five pills and their rows.
  // "Unclear" is the bucket the invented household fills this month.
  { id: "banking-details", path: "/banking?bucket=uncertain", ready: ['[data-testid="br-summary"]', '[data-testid="br-planned"]'] },
  { id: "amex", path: "/amex", ready: ['[data-testid="cards-owed-total"]', '[data-testid^="row-amex-"]'] },
  // Stage 5: /spending/week, /spending/month and /allowances redirect to /budget (nothing of their own to walk).
  { id: "forecast", path: "/forecast", ready: ['[data-testid="forecast-lowest"]', '[data-testid="chart-surface"] .recharts-surface'] },
  { id: "avalanche", path: "/avalanche", ready: ['[data-testid="avalanche-weekly-list"]', '[data-testid="payoff-order"]', '[data-testid="avalanche-hero"] [role="img"] svg:has(.line-draw path)'] },
  { id: "debt", path: "/debt", ready: ['[data-testid="avalanche-weekly-list"]', '[data-testid="payoff-order"]', '[data-testid="avalanche-hero"] [role="img"] svg:has(.line-draw path)'] },
  { id: "debts", path: "/debts", ready: ['[data-testid="avalanche-weekly-list"]', '[data-testid="payoff-order"]', '[data-testid="avalanche-hero"] [role="img"] svg:has(.line-draw path)'] },
  { id: "budget", path: "/budget", ready: ['[data-testid="budget-page"] [data-testid="headline"]', '[data-testid="by-group"]', '[data-testid="biggest-charges"]'] },
  { id: "bills", path: "/bills", ready: ['[data-testid="bills-list"]', '[data-testid="month-strip"]'] },
  { id: "bills-all", path: "/bills/all", ready: ['[data-testid="bills-list"]', '[data-testid="money-in"]'] },
  { id: "review", path: "/review", ready: ['[data-testid="br-summary"]', '[data-testid="ny-items"]'] },
  { id: "review-categories", path: "/review/categories", ready: ['[data-testid="br-summary"]', '[data-testid="ny-items"]'] },
  { id: "transactions", path: "/transactions", ready: ['[data-testid="register-tiles"]', '[data-testid^="row-tx-"]'] },
  { id: "settings", path: "/settings", ready: ['[data-testid="plaid-item-pi-cedar-hollow"]'] },
  // (Fix pass 3) Watch: the open findings, this week's lines and the daily record.
  { id: "watch", path: "/watch", ready: ['[data-testid="watch-head"]', '[data-testid="watch-open-f1"]', '[data-testid="watch-record-table"]', '[data-testid="watch-card-plan"]'] },
  // (New bank) The household with a second checking at the card issuer and four cards (`household` → x-household, api/newBank.mjs):
  // Settings → Banks with the Main bank choice, the same with none chosen, Banking asking to pick, and the Cards page with four cards.
  { id: "newbank-banks", path: "/settings", household: "newbank", ready: ['[data-testid="main-bank-list"]', '[data-testid="plaid-item-pi-juniper-cards"]'] },
  { id: "newbank-banks-pick", path: "/settings", household: "pick", ready: ['[data-testid="main-bank-pick"]', '[data-testid="main-bank-list"]'] },
  { id: "newbank-banking-pick", path: "/banking", household: "pick", ready: ['[data-testid="br-pick-main-bank"]', '[data-testid="main-bank-list"]'] },
  { id: "newbank-cards", path: "/amex", household: "newbank", ready: ['[data-testid="cards-owed-total"]', '[data-testid="cards-owed-acc-ext-card-d-9015"]', '[data-testid^="row-amex-"]'] },
  // (Get it back) Cards' second tab: the band, the schedule grid, the cards and the perks.
  { id: "get-it-back", path: "/amex/back", ready: ['[data-testid="gib-hero"]', '[data-testid="gib-schedule"] [data-state]', '[data-testid="gib-card-a"]', '[data-testid="gib-free"] li'] },
  // Stage 8: Rules (the counts, the learned names and the ranked categories).
  { id: "rules", path: "/mapping-rules", ready: ['[data-testid="rules-count"]', '[data-testid="learned-rules"]', '[data-testid="rule-category-cards"]'] },
];
/** The fixture's "today", 10:00 in the household's zone. */
export const NOW = "2026-11-10T16:00:00.000Z";
export const TZ = "America/Chicago";
/** The browser key lib/theme.ts and index.html's boot script keep the pick in. */
export const APPEARANCE_KEY = "h2:appearance";

/** The household a page asks for (`p.household`), sent as a header on every /api call the page makes; none = the usual one. */
const HOUSEHOLD_ROUTE = new WeakMap();
async function useHousehold(page, household) {
  const prev = HOUSEHOLD_ROUTE.get(page);
  if (prev) { await page.unroute("**/api/**", prev); HOUSEHOLD_ROUTE.delete(page); }
  if (!household) return;
  const h = (route) => route.continue({ headers: { ...route.request().headers(), "x-household": household } });
  await page.route("**/api/**", h);
  HOUSEHOLD_ROUTE.set(page, h);
}

/** Open `p` and wait for its content. Returns "" or what never came. */
export async function visit(page, base, p) {
  await useHousehold(page, p.household);
  await page.goto(base + p.path, { waitUntil: "load" });
  let miss = "";
  for (const sel of p.ready) {
    const ok = await page.waitForSelector(sel, { timeout: 20_000, state: "visible" }).then(() => true, () => false);
    if (!ok) miss ||= `${sel} never appeared`;
  }
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(900); // charts settle, lazy panels land
  return miss;
}

/** Grow the window until the shell's one scroller (<main>) has nothing left to scroll, so one still holds the whole page. */
export async function growToFit(page, width, height, cap = 9000) {
  const extra = await page.evaluate(() => {
    const m = document.querySelector("[data-shell-scroller]");
    const a = m ? m.scrollHeight - m.clientHeight : 0;
    const d = document.documentElement.scrollHeight - window.innerHeight;
    return Math.max(a, d, 0);
  });
  if (extra > 4) {
    await page.setViewportSize({ width, height: Math.min(cap, height + extra + 8) });
    await page.waitForTimeout(700);
  }
}
