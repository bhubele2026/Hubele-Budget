// ONE switch for the second-bank path. With it on, the household can link a second bank account and the figures read
// EVERY linked checking account together (lib/bankSet.ts): the Forecast, Banking, the spine's bank fields, "Pay this
// Friday" and the Watch's cash sum them, a bill or debit is subtracted once whichever account it posts on, a transfer
// between the household's own accounts is no spending (lib/ownTransfers.ts), and savings stay apart. With it off, one bank
// is the household's bank and a bank account other than the first is never stored.
// `H2_SECOND_BANK=on|off` overrides. (The API test run defaults to on; `H2_SECOND_BANK_TEST=off` runs it off.)
export const SECOND_BANK_ENABLED = true;

export function secondBankEnabled(): boolean {
  const o = process.env["H2_SECOND_BANK"];
  if (o === "on") return true;
  if (o === "off") return false;
  return SECOND_BANK_ENABLED;
}
