# lib/db/migrations — the SQL production runs

Every schema change ships here as a numbered SQL file. The runner
(`lib/db/src/migrate.ts`) applies the files the `schema_migrations` ledger has
not seen, in file-name order, each in its own transaction together with its
ledger row. It runs in two places, both idempotent:

- **At server boot, before listen** (`artifacts/api-server/src/boot.ts`),
  unless `MIGRATE_ON_BOOT=false`. A failing file exits the process 1, the new
  instance never passes Render's health check, and **the old build keeps
  serving.**
- **As Render's Pre-Deploy Command**, `node artifacts/api-server/dist/migrate.mjs`
  — once it is set in the Render dashboard. (The service was created through
  the API, so `render.yaml`'s `preDeployCommand` is informational.) A failing
  file exits 1 and cancels the deploy.

Run it locally after `pnpm run build`; it is safe to run any number of times.

Dev databases and the API test suite still use `drizzle-kit push`
(`pnpm --filter @workspace/db run push`). `lib/db/drizzle/*.sql` is legacy
history: nothing runs those files.

## Rules

1. **Every statement is idempotent.** `CREATE TABLE IF NOT EXISTS`,
   `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`,
   `INSERT … ON CONFLICT DO NOTHING`. A file must be safe on a database where
   `drizzle-kit push` already created the objects (every dev and test DB).
2. **Additive only.** The old build keeps serving until the new one is healthy,
   and it serves against the new schema in between — so new columns are
   nullable or carry a default, and nothing is renamed or dropped. **Never DROP
   in the same release as the code that stops reading it**; the drop ships in a
   later release, once nothing reads the column.
3. **Backfills live in the same file** as the column they fill, written so a
   second run changes nothing (`WHERE new_col IS DISTINCT FROM …` / `= false`).
4. **Never edit a file that has been merged.** The runner stores each file's
   sha256 and refuses to run at all if an applied file changed. Fix forward in
   a new file.
5. **The drizzle schema must match the SQL.** `lib/db/src/schema` stays the
   type source. Every table and column a file creates is declared there with
   the same type, nullability and default — `drizzle-kit push` drops public
   tables it does not know, and the runner's own ledger is declared for that
   reason. `schemaMigrations.integration.test.ts` checks the drizzle columns
   exist and replays `0002` against a pre-migration copy of `transactions`.
6. **One transaction per file, so no `CONCURRENTLY`.** `CREATE INDEX
   CONCURRENTLY` cannot run inside a transaction; on tables this size a plain
   `CREATE INDEX IF NOT EXISTS` is fine. Each file runs with a 15 s
   `lock_timeout`, so a statement queued behind live traffic fails the deploy
   instead of stalling the app.
7. **No real data.** This repo is public: no merchants, amounts, names or ids
   from the household in a migration or its comments.

## Naming and reserved ranges

`NNNN_short_description.sql`, four digits, applied in name order. Each package
of the reinvention owns a range so parallel branches never collide:

| Range | Package | Range | Package |
|---|---|---|---|
| 0001–0009 | PR-0 | 0090s | AI-4a |
| 0010–0019 | AI-0 | 0100s | AI-4b |
| 0020s | PR-A | 0110s | PR-E |
| 0030s | AI-1 | 0120s | PR-F |
| 0040s | PR-B | 0130s | PR-G |
| 0050s | AI-2 | 0140s | AI-5 |
| 0060s | PR-D | 0150s | PR-H |
| 0070s | AI-3 | 0160s | AI-6 |
| 0080s | PR-C | 0170s | FIN-5 (rule audit) |
| | | 0180s | FIN-2 (pending payments) |
| | | 0190s | NAV-S4 (banking review) |
| | | 0200s | PERF-3 (read indexes) |
| | | 0210s | FIN2-F5 (card balance read) |
| | | 0220s | PREM-Q2 (corrections: undo flags, applied fixes) |
| | | 0230s | WN (What's new reads) |
| | | 0240s | AVAL-W (weekly avalanche payments) |
| | | 0250s | BANK-AUTO (bank rows arrive sorted) |
| | | 0251 | PERF (household data revision: the ledger cache's invalidation triggers) |
| | | 0253 | WSPLIT (the weekly everyday amount, split across categories) |
| | | 0255 | F1 item 7 (past "We paid it" claims move to the Avalanche payment envelope) |
| | | 0256 | F1 item 3 ("same payment" joins the applied-fix kinds) |
| | | 0257 | WATCH-W1 (hourly look: watch_runs, finding answers, new kinds) |
| | | 0258 | WATCH-W2 (the Watch's texts: per-member settings, text queue) |
| | | 0259 | WATCH-W3 (the Watch's learned rules and facts) |
| | | 0261 | BRAIN (household facts: what H2 knows about us) |
| | | 0262 | WATCH-W7 (the Sunday week review) |
| | | 0263–0266 | NEWBANK (card-issuer bank ledger, own-account transfers, listed_at, before_own_transfers) |
| | | 0271 | NEWBANK (import_floor_date: an added account never imports before its link month) |
| | | 0270 | PERF-2 (revision triggers for the page answers' cache: debt milestones, sync attempts) |
| | | 0272 | WATCH card plan (card_plan_accounts, card_plan_rules: the Watch's card-plan stage) |
| | | 0273 | ON-ITS-WAY (transactions.not_from_checking: a card payment paid from somewhere other than the main checking account) |
| | | 0274 | ON-ITS-WAY Watch (agent_findings.kind gains 'on_its_way') |
| | | 0275 | Watch Record (a past day holds that day's last look, not the morning's first) |
| | | 0276 | Pay first (debts.pay_first: a debt the payoff plan pays ahead of the rate order) |
| | | 0277 | TWO-BANKS (forecast_settings.retired_checking_ids: unlinked checking accounts, payment evidence only) |
| | | 0278 | GET IT BACK (card fee and reward columns, earn and perk rules, card_plan_marks) |
| | | 0279 | GET IT BACK (fee_from, fee_terms, the stated_reward rule kind) |

Packages may merge out of numeric order. The runner applies any file it has not
recorded, whatever its number, so a lower-numbered file that lands later still
runs — which is one more reason every file must stand on its own.
