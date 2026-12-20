// (Watch: card plan) The Card plan card's invented household: the day's report as the server's code made it from a made-up
// rule set ("Corner Grocer", "Lakeside Rewards Card ··5678", ...) on 2026-11-10, and the rows its lines open.
export const watchCardPlan = {
  "hasRules": true,
  "report": {
    "date": "2026-11-10",
    "followed": [
      {
        "check": "credit",
        "key": "credit:ride-credit:2026-11-01",
        "text": "Rideshare credit: $15 credit used this month, Nov 2.",
        "ruleRef": "ride-credit",
        "txnIds": [
          "00000000-0000-4000-8000-000000000009"
        ],
        "flag": false,
        "severity": "info"
      },
      {
        "check": "credit",
        "key": "credit:travel-credit:2026-01-01",
        "text": "Travel credit: $200 credit used this year, Feb 3.",
        "ruleRef": "travel-credit",
        "txnIds": [
          "00000000-0000-4000-8000-000000000010"
        ],
        "flag": false,
        "severity": "info"
      },
      {
        "check": "posting",
        "key": "posting:payoff",
        "text": "Payoff to the old card: $500 arrived on Pine Old Card \u00b7\u00b79012, Nov 4.",
        "ruleRef": "payoff",
        "txnIds": [
          "00000000-0000-4000-8000-000000000011"
        ],
        "flag": false,
        "severity": "info"
      }
    ],
    "broken": [
      {
        "check": "wrong_account",
        "key": "wrong:groceries",
        "text": "Corner Grocer: 1 charge, $43, on Harbor Bank Everyday \u00b7\u00b71234. The plan says Lakeside Rewards Card \u00b7\u00b75678.",
        "ruleRef": "groceries",
        "txnIds": [
          "00000000-0000-4000-8000-000000000001"
        ],
        "flag": true,
        "severity": "watch"
      },
      {
        "check": "left_account",
        "key": "left:streaming",
        "text": "Streamly is still paid through Pine Old Card \u00b7\u00b79012, which retired after Oct 31. The plan says Lakeside Rewards Card \u00b7\u00b75678.",
        "ruleRef": "streaming",
        "txnIds": [
          "00000000-0000-4000-8000-000000000002"
        ],
        "flag": true,
        "severity": "watch"
      },
      {
        "check": "retiring",
        "key": "retiring:oldcard",
        "text": "Pine Old Card \u00b7\u00b79012: 1 new charge, $23, after Oct 31.",
        "ruleRef": null,
        "txnIds": [
          "00000000-0000-4000-8000-000000000003"
        ],
        "flag": true,
        "severity": "watch"
      },
      {
        "check": "recurring",
        "key": "recurring:61ff5295de",
        "text": "A recurring charge, $14 on Nov 9, is not on the plan.",
        "ruleRef": null,
        "txnIds": [
          "00000000-0000-4000-8000-000000000004",
          "00000000-0000-4000-8000-000000000005"
        ],
        "flag": true,
        "severity": "watch"
      },
      {
        "check": "interest",
        "key": "interest:e5197531-cf0b-4d10-b52b-0e4eec3cbfdd",
        "text": "Lakeside Rewards Card \u00b7\u00b75678: interest of $18 charged on Nov 8.",
        "ruleRef": null,
        "txnIds": [
          "00000000-0000-4000-8000-000000000006"
        ],
        "flag": true,
        "severity": "watch"
      },
      {
        "check": "posting",
        "key": "posting:refund",
        "text": "Insurance refund: $120 was due on Harbor Bank Everyday \u00b7\u00b71234 by Nov 7 and has not arrived.",
        "ruleRef": "refund",
        "txnIds": [],
        "flag": true,
        "severity": "watch"
      }
    ],
    "comingUp": [
      {
        "check": "credit",
        "key": "credit:dining-credit:2026-11-01",
        "text": "Dining credit: $10 credit not used this month. Ends Nov 30, 20 days left.",
        "ruleRef": "dining-credit",
        "txnIds": [],
        "flag": false,
        "severity": "info"
      },
      {
        "check": "cap",
        "ruleRef": "grocery-cap",
        "txnIds": [
          "00000000-0000-4000-8000-000000000007",
          "00000000-0000-4000-8000-000000000008"
        ],
        "key": "cap:grocery-cap:2026:80",
        "text": "Grocery rewards cap: $841 of the $1,000 cap so far this year (84%). Nearing the cap.",
        "flag": true,
        "severity": "info"
      }
    ],
    "cannotSee": [
      // (Polish Q2) Eleven lines on three unlinked cards, as the report carries them: the card's key and label and the rule's label on each.
      ...[["ghost", "Ghost Card \u00b7\u00b70000", 4], ["maple", "Maple Card \u00b7\u00b78800", 2], ["birch", "Birch Card \u00b7\u00b76600", 6]].flatMap(([key, label, n]) =>
        Array.from({ length: n }, (_, i) => ({
          check: "not_linked",
          key: `not_linked:${key}-${i + 1}`,
          text: `${label.split(" \u00b7")[0]} rule ${i + 1}: ${label} is not linked: cannot see.`,
          ruleRef: `${key}-${i + 1}`,
          txnIds: [],
          flag: false,
          severity: "info",
          accountKey: key,
          accountLabel: label,
          ruleLabel: `${label.split(" \u00b7")[0]} rule ${i + 1}`,
        })),
      ),
    ]
  },
  "text": ""
};

const ROWS = {
  "00000000-0000-4000-8000-000000000001": {
    "id": "00000000-0000-4000-8000-000000000001",
    "date": "2026-11-07",
    "name": "Corner Grocer",
    "accountName": "Harbor Bank Everyday",
    "mask": "1234",
    "categoryName": "Groceries",
    "pending": false,
    "amount": "42.50"
  },
  "00000000-0000-4000-8000-000000000007": {
    "id": "00000000-0000-4000-8000-000000000007",
    "date": "2026-11-03",
    "name": "Corner Grocer",
    "accountName": "Lakeside Rewards Card",
    "mask": "5678",
    "categoryName": "Groceries",
    "pending": false,
    "amount": "61.00"
  },
  "00000000-0000-4000-8000-000000000008": {
    "id": "00000000-0000-4000-8000-000000000008",
    "date": "2026-06-14",
    "name": "Corner Grocer",
    "accountName": "Lakeside Rewards Card",
    "mask": "5678",
    "categoryName": "Groceries",
    "pending": false,
    "amount": "780.00"
  },
  "00000000-0000-4000-8000-000000000002": {
    "id": "00000000-0000-4000-8000-000000000002",
    "date": "2026-11-05",
    "name": "Streamly",
    "accountName": "Pine Old Card",
    "mask": "9012",
    "categoryName": "Subscriptions",
    "pending": false,
    "amount": "15.99"
  },
  "00000000-0000-4000-8000-000000000003": {
    "id": "00000000-0000-4000-8000-000000000003",
    "date": "2026-11-06",
    "name": "Pet Shop",
    "accountName": "Pine Old Card",
    "mask": "9012",
    "categoryName": "Pets",
    "pending": false,
    "amount": "23.00"
  },
  "00000000-0000-4000-8000-000000000004": {
    "id": "00000000-0000-4000-8000-000000000004",
    "date": "2026-10-09",
    "name": "Garden Box",
    "accountName": "Lakeside Rewards Card",
    "mask": "5678",
    "categoryName": "Home",
    "pending": false,
    "amount": "14.00"
  },
  "00000000-0000-4000-8000-000000000005": {
    "id": "00000000-0000-4000-8000-000000000005",
    "date": "2026-11-09",
    "name": "Garden Box",
    "accountName": "Lakeside Rewards Card",
    "mask": "5678",
    "categoryName": "Home",
    "pending": false,
    "amount": "14.00"
  },
  "00000000-0000-4000-8000-000000000006": {
    "id": "00000000-0000-4000-8000-000000000006",
    "date": "2026-11-08",
    "name": "Purchase interest charge",
    "accountName": "Lakeside Rewards Card",
    "mask": "5678",
    "categoryName": "Fees",
    "pending": false,
    "amount": "18.40"
  },
  "00000000-0000-4000-8000-000000000009": {
    "id": "00000000-0000-4000-8000-000000000009",
    "date": "2026-11-02",
    "name": "Ride Co",
    "accountName": "Lakeside Rewards Card",
    "mask": "5678",
    "categoryName": "Transport",
    "pending": false,
    "amount": "22.00"
  },
  "00000000-0000-4000-8000-000000000010": {
    "id": "00000000-0000-4000-8000-000000000010",
    "date": "2026-02-03",
    "name": "Airline Co",
    "accountName": "Lakeside Rewards Card",
    "mask": "5678",
    "categoryName": "Travel",
    "pending": false,
    "amount": "210.00"
  },
  "00000000-0000-4000-8000-000000000011": {
    "id": "00000000-0000-4000-8000-000000000011",
    "date": "2026-11-04",
    "name": "Payment thank you",
    "accountName": "Pine Old Card",
    "mask": "9012",
    "categoryName": "Transfer",
    "pending": false,
    "amount": "-500.00"
  }
};

export function watchCardPlanRows(q) {
  const rows = (q.get("ids") ?? "").split(",").map((id) => ROWS[id]).filter(Boolean);
  const total = rows.reduce((t, r) => t + Math.round(Number(r.amount) * 100), 0) / 100;
  return { period: { from: rows.map((r) => r.date).sort()[0] ?? "", to: rows.map((r) => r.date).sort().slice(-1)[0] ?? "" }, total: total.toFixed(2), liveTotal: total.toFixed(2), count: rows.length, capped: false, limit: 100, note: null, rows };
}
