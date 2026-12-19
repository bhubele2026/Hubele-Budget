import { describe, it, expect } from "vitest";
import { legacySummary } from "../routes/watch";
import { say } from "../monitor/detectors/watchHelpers";
import { say as brainSay } from "../watch/brain/format";

// (Watch) A negative amount in a finding's summary prints "-$397", never "$-397".

describe("a negative amount keeps its sign in front of the dollar sign", () => {
  it("the finding summary on the Watch page", () => {
    expect(legacySummary("shortfall_before_income", { lowestUntilPayday: -397, cashBuffer: 500 })).toBe(
      "Checking is projected to reach -$397 before payday, under the $500 cushion.",
    );
    expect(legacySummary("shortfall_before_income", { lowestUntilPayday: 1240, cashBuffer: 500 })).toBe(
      "Checking is projected to reach $1,240 before payday, under the $500 cushion.",
    );
    expect(legacySummary("shortfall_before_income", { lowestUntilPayday: -0.4, cashBuffer: 500 })).toContain("reach $0 before");
  });
  it("the detectors' one-line helper and the Brain's", () => {
    expect(say(-397)).toBe("-$397");
    expect(say(-1240.4)).toBe("-$1,240");
    expect(say(85)).toBe("$85");
    expect(brainSay(-39_700)).toBe("-$397");
    expect(brainSay(124_000)).toBe("$1,240");
  });
});
