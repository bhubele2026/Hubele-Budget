// (AI-4b) Every fixed line the recap channel texts or shows. ASCII only
// (GSM-7), each under 160 characters, each naming how to stop.

export const CONSENT_TEXT_VERSION = "2026-12-v1";

/** Shown in the app next to the phone-number field; the member agrees to exactly this. */
export const CONSENT_TEXT =
  "I agree to get H2 Budget texts at this number: a morning text every day and an alert when the budget is broken, " +
  "up to 6 alerts a day. Message and data rates may apply. Reply STOP to opt out or HELP for help. " +
  "Agreeing is not a condition of using H2.";

export function verificationBody(code: string): string {
  return `H2 code ${code}. Enter it in H2 to confirm texts to this number. Msg&data rates may apply. Reply STOP to opt out.`;
}

/** The fixed test-send line, rendered with the member's own settings. */
export function testBody(morningAt: string): string {
  return `H2 test: texts to this number work. Alerts when the budget is broken, a morning text at ${morningAt}. Reply STOP to opt out.`;
}

/** The one short answer to an OK / K / EXPECTED / FINE reply. */
export const EXPECTED_REPLY = "H2: marked as expected. It will not be texted again.";
export const NOTHING_TO_ANSWER_REPLY = "H2: nothing waiting to answer. Open H2 to see what it found.";

export const STOP_REPLY = "H2: you are unsubscribed and will get no more texts. Reply START to turn them back on.";
export const START_REPLY = "H2: texts are back on for this number. Reply STOP to opt out.";
export const HELP_REPLY =
  "H2 Budget: budget alerts and a morning text. Reply LESS for the morning text only, MORE for every alert, OK to mark an alert as expected. Manage them in H2 settings. Reply STOP to opt out. Msg&data rates may apply.";
export const LESS_REPLY = "H2: morning text only. Alerts will wait for it. Reply MORE for every alert.";
export const MORE_REPLY = "H2: every alert, plus the morning text. Reply LESS for the morning text only.";
