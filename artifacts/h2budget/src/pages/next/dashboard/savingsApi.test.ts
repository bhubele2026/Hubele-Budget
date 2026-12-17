import { describe, expect, it } from "vitest";
import {
  getListGoalMovesUrl,
  getListGoalSpendCandidatesUrl,
  getSpendFromGoalUrl,
  getAdjustGoalUrl,
  getUndoGoalMoveUrl,
  getListGoalMovesQueryKey,
  getListGoalSpendCandidatesQueryKey,
} from "@workspace/api-client-react";
import { adjustUrl, candidatesUrl, goalCandidatesKey, goalMovesKey, movesUrl, spendUrl, undoUrl } from "./savingsApi";

// The lazy Savings chunk calls the goal endpoints through `customFetch` (see savingsApi.ts). These pin its URLs and
// keys to the generated client's, so the two cannot drift.
describe("savingsApi matches the generated client", () => {
  it("urls", () => {
    expect(movesUrl("g1", 20)).toBe(getListGoalMovesUrl("g1", { limit: 20 }));
    expect(candidatesUrl("g1")).toBe(getListGoalSpendCandidatesUrl("g1"));
    expect(spendUrl("g1")).toBe(getSpendFromGoalUrl("g1"));
    expect(adjustUrl("g1")).toBe(getAdjustGoalUrl("g1"));
    expect(undoUrl("g1", "m1")).toBe(getUndoGoalMoveUrl("g1", "m1"));
  });
  it("query keys", () => {
    expect(goalMovesKey("g1", 20)).toEqual(getListGoalMovesQueryKey("g1", { limit: 20 }));
    expect(goalCandidatesKey("g1")).toEqual(getListGoalSpendCandidatesQueryKey("g1"));
  });
});
