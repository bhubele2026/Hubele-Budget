// (ON ITS WAY) The invented household's two card payments the bank has not matched yet: GET /api/forecast/on-its-way.
// Each is a card's own "Online Payment - Thank You" credit (yesterday's, and today's); the checking debit has not posted. The
// answer is the click-in shape: negative amounts, as the chip's figure counts them (money leaving checking), largest first.
import * as L from "./ledger.mjs";

const { TODAY, money } = L;
const yesterday = new Date(`${TODAY}T12:00:00Z`);
yesterday.setUTCDate(yesterday.getUTCDate() - 1);
const DAY_BEFORE = yesterday.toISOString().slice(0, 10);

const HELD = [
  { id: "00000000-0000-4000-8000-0000000000a1", card: L.CARD_A, date: DAY_BEFORE, cents: 65000 },
  { id: "00000000-0000-4000-8000-0000000000b2", card: L.CARD_B, date: TODAY, cents: 12050 },
];

/** GET /api/forecast/on-its-way?limit= */
export function onItsWay(q) {
  const limit = Math.max(1, Math.min(100, Number(q.get("limit")) || 100));
  const sorted = [...HELD].sort((a, b) => b.cents - a.cents);
  const total = sorted.reduce((s, h) => s + h.cents, 0);
  return {
    total: money(-total / 100),
    count: sorted.length,
    capped: sorted.length > limit,
    limit,
    rows: sorted.slice(0, limit).map((h) => ({
      id: h.id, key: h.id, date: h.date, name: "Online Payment - Thank You", description: "Online Payment - Thank You",
      accountName: h.card.name, mask: h.card.mask, categoryId: null, categoryName: null, pending: false, amount: money(-h.cents / 100),
    })),
  };
}
