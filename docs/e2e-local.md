# Running the e2e suite locally

The Playwright specs in `artifacts/h2budget/e2e/` drive the real app in a headless browser. They sign in through a
**test-only stand-in for the sign-in service**, so they need no sign-in keys and no network sign-in.

## One command

    export PATH=$HOME/.local/node/bin:$PATH
    export DATABASE_URL=postgresql://$USER@localhost:5432/h2budget_e2e_test     # a database on this machine whose name ends in _test
    pnpm --filter @workspace/h2budget run e2e:passing     # the specs in e2e/passing-specs.json (what CI runs)
    pnpm --filter @workspace/h2budget run e2e              # every spec in the folder (see the fix2-e2e note: most are stale)
    pnpm --filter @workspace/h2budget run e2e -- e2e/transactions-transfer-override.spec.ts    # one spec

Create the database once (`createdb h2budget_e2e_test`). The run does the rest, in order:

1. refuses a `DATABASE_URL` that is not on this machine with a name ending in `_test`, and `NODE_ENV=production`;
2. pushes the schema (`pnpm --filter @workspace/db run push`; the server applies the SQL migrations on boot);
3. builds the **e2e API bundle** (`e2e/stand-in/build-api.mjs`, into `artifacts/api-server/tmp/e2e/`) and the **e2e web
   bundle** (`e2e/stand-in/vite.e2e.config.ts`, into `artifacts/h2budget/tmp/e2e/web/`), both git-ignored;
4. starts the API, which also serves the web bundle, on `E2E_PORT` (default 8214), and waits for `/api/healthz`;
5. runs Playwright against `http://localhost:8214`;
6. stops the one server process it started.

Extra arguments after `--` go to `playwright test` (`--grep`, `--headed`, `--reporter`, `--timeout`). Browsers: once,
`pnpm --filter @workspace/h2budget exec playwright install chromium`.

Specs use made-up households. Test users are never deleted (they are rows in your local test database); use a
throwaway database, or drop and recreate it, if it grows.

## What the stand-in is

- `e2e/stand-in/identity.ts`: who is signed in is one cookie, `h2_e2e_user` (the person's email); the API also takes the
  same value in an `x-h2-e2e-user` header. The user id is derived from the email, so a new email is a new person and
  a new household.
- `e2e/stand-in/clerk-express.ts`: replaces `@clerk/express` in the e2e API bundle. `getAuth` reads the cookie or
  header; `clerkClient` answers users from the id and returns no invitations.
- `e2e/stand-in/clerk-react.tsx` (+ `clerk-internal.ts`, `clerk-themes.ts`): replace `@clerk/react` in the e2e web
  bundle. Signed in when the cookie is set, signed out when it is not.
- `e2e/helpers/clerk.ts`: with `E2E_AUTH_STAND_IN=1`, `createTestUser` makes up an email and `signInAndOpen` sets the
  cookie; without the flag both go through the real sign-in service as before. `provisionTestHousehold` and the other
  helpers are unchanged. `e2e/helpers/bank.ts` links a made-up Chase account or Amex card (the rebuilt Register and
  Cards pages open only on a linked account).

## What it is not

- Not a sign-in test. It proves nothing about the real sign-in service, sessions, invitations or roles.
- Not in any production build. The aliases live only in `build-api.mjs` and `vite.e2e.config.ts`; `pnpm run build`, the
  Render build and `artifacts/api-server/build.mjs` never read them. `src/e2eStandInKeptOut.test.ts` fails if the
  production API or web bundle contains the stand-in's marker strings (`H2_E2E_AUTH_STAND_IN`, `h2_e2e_user`,
  `x-h2-e2e-user`), and CI runs it after the production build with `REQUIRE_PROD_BUNDLES=1`.
- Not startable by accident. The stand-in API throws on load unless `E2E_AUTH_STAND_IN=1`, `NODE_ENV` is not
  `production`, and `DATABASE_URL` is a local host AND a database whose name ends in `_test` (`databaseIsLocalTest` in `e2e/helpers/localOnly.ts`). It also answers 403 to any request not from a loopback address.
- Not a new route or dependency: it adds nothing to the real app, and no package.

## CI

The `e2e` job (still behind the repo variable `E2E_ENABLED=true`) starts a Postgres 16 service, sets a local
`DATABASE_URL` and `E2E_AUTH_STAND_IN=1`, installs Chromium and runs `e2e:passing`. It holds no secrets.

## Which specs run

`e2e/passing-specs.json` lists the specs CI runs. A spec joins it only after it has passed twice in a row. The rest of
the folder was written before the rebuild and is listed, one line each, in `docs/reviews/2026-12-18-fix2-e2e.md`.
