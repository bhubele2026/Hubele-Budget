// ONE switch for the second-bank path. The Forecast reads ONE bank (routes/forecast.ts, forecastLedger.ts, bankLedger.ts),
// so until it can read more than one, the household cannot add a second bank account or switch its main bank. Flip
// SECOND_BANK_ENABLED to true when that work lands; every second-bank code path and test stays in place behind it.
// (The API test run sets H2_SECOND_BANK=on so the whole second-bank suite keeps running.)
export const SECOND_BANK_ENABLED = false;

export function secondBankEnabled(): boolean {
  const o = process.env["H2_SECOND_BANK"];
  if (o === "on") return true;
  if (o === "off") return false;
  return SECOND_BANK_ENABLED;
}
