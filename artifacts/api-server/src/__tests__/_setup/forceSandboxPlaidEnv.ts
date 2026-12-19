// (#654) Force PLAID_ENV=sandbox for the api-server test suite. The
// real .env in this repl is `PLAID_ENV=Production`, but virtually
// every integration test seeds Plaid items with `access-sandbox-…`
// access tokens (and mocks the Plaid client to return canned
// responses, so the env never actually matters). The env-mismatch
// guard added in #654 would otherwise short-circuit those flows
// before the mocks are exercised, breaking dozens of pre-existing
// tests that have nothing to do with #654.
//
// Tests that specifically need a non-sandbox PLAID_ENV (the
// plaidEnvMismatchToken integration test, the plaidEnv unit test)
// override `process.env.PLAID_ENV` themselves at module load and
// restore it in afterAll, which composes correctly with this default.
process.env.PLAID_ENV = "sandbox";

// (Watch) `OWNER_EMAIL` switches the texting gate (`lib/watch/gate.ts`) on. The whole suite runs in ONE process, so a
// file that sets it at load (or inside a test) would otherwise leave it set for every file after it. This setup file
// runs before each test file loads: remember what the variable was, and put it back when that file is done.
import { afterAll } from "vitest";
const ownerEmailBefore = process.env.OWNER_EMAIL;
afterAll(() => {
  if (ownerEmailBefore === undefined) delete process.env.OWNER_EMAIL;
  else process.env.OWNER_EMAIL = ownerEmailBefore;
});
