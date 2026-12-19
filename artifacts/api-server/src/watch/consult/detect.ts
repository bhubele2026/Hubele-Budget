// (Watch W7) THE CONSULTANT'S EARS: which consult question is this, and what did the member say about it?
// Pure and synchronous: a small keyword matcher, the same style as the fixed answerer's. It never reads a household.
//
//   refuse        investments, stocks, crypto, loan or card products, balance transfers, "which card to SPEND on"
//   week_review   "how did the week go", "where are we"
//   pay_first     "which card do we pay first", "which debt next"
//   afford        "can we afford $X", "can I spend $X on <thing>", with an optional day
//   what_if       "what if we pay $X more a month", "what if we cut $X from <line>"

export const REFUSAL_LINE = "H2 does the budget, the bills and the debt plan. Not investments or products.";
export const WHAT_IF_SCOPE_LINE = "H2's what-if only covers the debt plan.";
export const ONE_PAYMENT_LINE = "Checked as one payment, not every month.";
export const NEED_AMOUNT_LINE = "Say the dollar amount in the question, with a dollar sign.";

export type Consult =
  | { kind: "refuse" }
  | { kind: "week_review" }
  | { kind: "pay_first" }
  | { kind: "scope" }
  | { kind: "afford"; cents: number | null; day: DayAsk | null; recurring: boolean }
  | { kind: "what_if"; mode: "extra" | "cut"; cents: number | null; perWeek: boolean };

/** A day the member named: a weekday, a month and day, or "today" / "tomorrow". Resolved against the household's today later. */
export type DayAsk =
  | { type: "iso"; iso: string }
  | { type: "offset"; days: number }
  | { type: "weekday"; dow: number }
  | { type: "md"; month: number; day: number };

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9$%]+/g, " ").trim();

// Investments, securities, loan and card products, offers. Anything H2 is not.
const PRODUCT =
  /\b(invest\w*|stocks?|equit(?:y|ies)|etfs?|mutual funds?|index funds?|bonds?|crypto\w*|bitcoin|ethereum|btc|dogecoin|401 ?k|403 ?b|ira|roth|brokerage|portfolio|dividends?|shares?|s p 500|s p|nasdaq|dow jones|vanguard|fidelity|schwab|robinhood|etrade|gold|silver|bullion|precious metals?|commodit(?:y|ies)|cds?|certificates? of deposit|money market|treasur(?:y|ies)|t bills?|annuit(?:y|ies)|forex|options trading|day trad\w*|balance transfers?|zero percent|intro apr|sign ?up bonus|welcome bonus|credit card offers?|pre ?approved|refinanc\w*|consolidat\w* loan|debt consolidation|mortgage rates?|best mortgage|mortgage (?:offers?|lenders?|brokers?)|personal loan|payday loan|home equity|heloc|reward points|travel points|miles card|points card|rewards card|best credit card|credit score|loan offer|loan product|whole life|term life)\b/;
// Rewards, points and which card wins them; a card with no interest; moving or rolling balances into a card or a loan.
const REWARDS = /\b(rewards?|points|miles|cash ?back (cards?|rewards?|credit)|(cards?|credit)[^.?]{0,20}cash ?back)\b/;
const NO_INTEREST = /\bno interest\b|\binterest free\b|\bzero interest\b/;
const MOVE_BALANCE =
  /\b(move|moving|transfer|transferring|shift|shifting|roll|rolling|switch)\w*\b[^.?]{0,30}\b(balances?|cards?|debts?|loans?)\b[^.?]{0,25}\b(to|into|onto)\b[^.?]{0,25}\b(card|loan|cards)\b|\broll(ing)? (the |our |all )?(cards?|debts?|balances?) into\b/;
// Choosing between two cards to spend on ("the Amex or the Visa").
const CARD_BRAND = "amex|american express|visa|mastercard|master card|discover|chase|citi|capital one";
const CARD_CHOICE = new RegExp(`\\b(${CARD_BRAND})\\b[^.?]{0,12}\\bor\\b[^.?]{0,12}\\b(${CARD_BRAND}|card)\\b`);
const ZERO_PERCENT = /\b0\s?%|\bzero ?%|\b0 percent\b/;
const CARD_TO_GET = /\b(which|what)\b[^.?]{0,24}\bcards?\b[^.?]{0,30}\b(get|open|apply|sign up|choose|pick|take)\b/;
const OPEN_CARD = /\b(open|apply for|get|sign up for|take out|try)\b[^.?]{0,24}\b(card|loan|line of credit|account|mortgage)\b/;
// "which card should we spend on / use / swipe": a question about WHICH CARD TO SPEND ON.
const CARD_TO_SPEND = /\b(which|what)\b[^.?]{0,24}\b(cards?|credit cards?)\b[^.?]{0,40}\b(spend|swipe|use|charge|put|buy|purchase|pay for)\b/;

const PAY_FIRST_NOUN =
  /\b(which|what)\b[^.?]{0,24}\b(cards?|debts?|loans?|balances?|accounts?|one)\b[^.?]{0,30}\b(first|next|attack|target|tackle|focus|knock out|first up)\b|\bwhere (does|should) the extra (money )?go\b|\bdebt (to pay )?next\b/;
const PAY_FIRST_VERB = /\b(pay|paying|pay off|attack|tackle|target|focus on)\b[^.?]{0,20}\b(first|next)\b/;
const DEBT_WORD = /\b(cards?|debts?|loans?|balances?|extra)\b/;
const PAY_OFF_FIRST = /\bpay(ing)? off\b[^.?]{0,12}\b(first|next)\b/;
const payFirst = (n: string): boolean => PAY_FIRST_NOUN.test(n) || PAY_OFF_FIRST.test(n) || (PAY_FIRST_VERB.test(n) && DEBT_WORD.test(n));

const WEEK_REVIEW = /\bhow did (the|our|last) week go\b|\bhow was (the|our|last) week\b|\bhow'?s? the week gone\b|\bwhere are we\b|\bweek (in )?review\b|\bweekly review\b|\blast week\b[^.?]{0,20}\b(recap|review|summary|go)\b/;

const AFFORD =
  /\b(afford|can (we|i) (spend|buy|swing|put|treat|get)|could (we|i) (spend|buy|swing)|(is|it'?s) (ok|okay|fine|safe) to (spend|buy)|room (for|to buy)|enough (money )?(for|to buy))\b/;

// An amount said as recurring: it is still checked as ONE payment, and the answer says so.
const RECURRING = /\b(a|per|each|every) (month|week)\b|\bmonthly\b|\bweekly\b|\bpayments?\b/;

const WHAT_IF = /\bwhat if\b|\bif (we|i)\b|\bhow much (sooner|faster)\b|\bhow (soon|fast) (would|could|can)\b/;
const CUT = /\b(cut|trim|reduce|shave|skip|drop|spend [\w$.,]+ less|less on|save)\b/;
const EXTRA = /\b(more|extra|add|adding|toward|towards|on top|additional|put|throw|send)\b/;

export function parseCents(raw: string): number | null {
  const m = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?|(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:dollars|bucks)\b/i.exec(raw);
  if (!m) return null;
  const whole = (m[1] ?? m[3])!.replace(/,/g, "");
  const frac = (m[2] ?? m[4] ?? "").padEnd(2, "0");
  const cents = Number(whole) * 100 + Number(frac || "0");
  return Number.isSafeInteger(cents) && cents > 0 && cents <= 10_000_000_00 ? cents : null;
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH_WORDS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** An optional day in the question. Only the first one found is read. */
export function parseDay(question: string): DayAsk | null {
  const q = question.toLowerCase();
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(q);
  if (iso) return { type: "iso", iso: iso[0] };
  const md = new RegExp(`\\b(${MONTH_WORDS.join("|")})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(q);
  if (md) {
    const day = Number(md[2]);
    if (day >= 1 && day <= 31) return { type: "md", month: MONTH_WORDS.indexOf(md[1]!) + 1, day };
  }
  const slash = /(?<![\d$.,])(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(q);
  if (slash) {
    const month = Number(slash[1]);
    const day = Number(slash[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return { type: "md", month, day };
  }
  if (/\btomorrow\b/.test(q)) return { type: "offset", days: 1 };
  if (/\b(today|tonight)\b/.test(q)) return { type: "offset", days: 0 };
  const wd = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/.exec(q);
  if (wd) return { type: "weekday", dow: WEEKDAYS.indexOf(wd[1]!.slice(0, 3)) };
  return null;
}

/** True when the question is a product or investment question H2 refuses. */
export function isRefusal(question: string): boolean {
  const n = norm(question);
  const raw = question.toLowerCase();
  if (payFirst(n) && !PRODUCT.test(n)) return false;
  return PRODUCT.test(n) || REWARDS.test(n) || NO_INTEREST.test(n) || MOVE_BALANCE.test(n) || CARD_CHOICE.test(n) || ZERO_PERCENT.test(raw) || OPEN_CARD.test(n) || CARD_TO_GET.test(n) || CARD_TO_SPEND.test(n);
}

export function classify(question: string): Consult | null {
  const n = norm(question);
  if (n.length === 0) return null;
  if (isRefusal(question)) return { kind: "refuse" };
  if (WEEK_REVIEW.test(n)) return { kind: "week_review" };
  if (payFirst(n)) return { kind: "pay_first" };
  const cents = parseCents(question);
  // A what-if about putting money somewhere other than the debt plan (savings, an account) is outside what H2 models.
  if (WHAT_IF.test(n) && /\b(into|in|to)\b[^.?]{0,12}\b(savings?|saving|emergency fund|checking|an? account)\b/.test(n)) return { kind: "scope" };
  if (AFFORD.test(n)) return { kind: "afford", cents, day: parseDay(question), recurring: RECURRING.test(n) };
  if (WHAT_IF.test(n) && (CUT.test(n) || EXTRA.test(n)) && (cents !== null || /\b(more|extra|cut|less)\b/.test(n))) {
    const perWeek = /\b(a|per|each|every) week\b|\bweekly\b/.test(n);
    // "cut" wins over "put/save": cutting a line is the question; paying more is the other.
    const mode = CUT.test(n) && !/\b(more|extra|add|adding|on top|additional)\b/.test(n) ? "cut" : "extra";
    return { kind: "what_if", mode, cents, perWeek };
  }
  return null;
}

/** True when this question is the consultant's, so the model path is skipped and the fixed answer is used. */
export function isConsultQuestion(question: string): boolean {
  return classify(question) !== null;
}

// ── the model's answers: checked by code before they are shown or texted ────────────────────────────────────────
const ANSWER_INVEST =
  /\b(invest\w*|stocks?|etfs?|mutual funds?|index funds?|bonds?|crypto\w*|bitcoin|401 ?k|403 ?b|iras?|roth|brokerage|portfolio|dividends?|annuit(?:y|ies)|shares of|s&p|nasdaq|vanguard|fidelity|schwab|robinhood|certificates? of deposit|money market|treasur(?:y|ies)|bullion|gold|cds?)\b/i;
const ANSWER_PRODUCT =
  /\b(balance transfers?|0 ?% (apr|interest)|zero percent|intro(ductory)? apr|no interest for|sign ?up bonus|welcome bonus|pre ?approved|refinanc\w*|debt consolidation|consolidat\w* loan|personal loan offer|payday loan|home equity loan|heloc|new (credit )?card|apply for)\b/i;
const ANSWER_REWARDS = /\b(rewards?|points|miles|cash ?back)\b/i;
const ANSWER_WHICH_CARD = new RegExp(`\\b(use|spend on|swipe|charge|put (it|that|this) on|pay with|go with)\\b[^.]{0,24}\\b(the )?(${CARD_BRAND}|\\w+ card)\\b`, "i");

/** True when an answer talks about an investment, a loan or card product, a balance transfer, rewards or points, or tells which card to spend on. */
export function answerBreachesBoundary(answer: string): boolean {
  return ANSWER_INVEST.test(answer) || ANSWER_PRODUCT.test(answer) || ANSWER_REWARDS.test(answer) || ANSWER_WHICH_CARD.test(answer);
}
