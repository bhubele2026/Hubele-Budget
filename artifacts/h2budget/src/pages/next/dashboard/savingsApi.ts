import { useMutation, useQuery } from "@tanstack/react-query";
import {
  customFetch,
  type GoalAdjustBody,
  type GoalMoveList,
  type GoalMoveResult,
  type GoalSpendBody,
  type GoalSpendCandidateList,
} from "@workspace/api-client-react";

/**
 * (SAVINGS) The four goal calls "Use it" makes, as thin hooks over the client's own `customFetch`.
 *
 * Why not the generated hooks: the main module is the entry chunk, and every generated hook a lazy chunk
 * imports from it is kept there. The five savings hooks, their keys and fetchers cost 2.6 KB of landing JS,
 * which the 622 KB cap does not have. This file lives in the lazy Savings chunk instead. The URLs and the first
 * query-key element are the generated ones, pinned by `savingsApi.test.ts` against `getListGoalMovesUrl` and
 * the rest, so the two cannot drift. Writes are invalidated by the app's `mutationCache` (`/api/goals…`).
 */
export const goalMovesKey = (id: string, limit: number) => [`/api/goals/${id}/moves`, { limit }] as const;
export const goalCandidatesKey = (id: string) => [`/api/goals/${id}/spend-candidates`] as const;

export const movesUrl = (id: string, limit: number) => `/api/goals/${id}/moves?limit=${limit}`;
export const candidatesUrl = (id: string) => `/api/goals/${id}/spend-candidates`;
export const spendUrl = (id: string) => `/api/goals/${id}/spend`;
export const adjustUrl = (id: string) => `/api/goals/${id}/adjust`;
export const undoUrl = (id: string, moveId: string) => `/api/goals/${id}/moves/${moveId}/undo`;

const post = <T,>(url: string, body?: unknown) =>
  customFetch<T>(url, {
    method: "POST",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });

export function useGoalMoves(id: string, limit: number, enabled: boolean) {
  return useQuery({
    queryKey: goalMovesKey(id, limit),
    queryFn: ({ signal }) => customFetch<GoalMoveList>(movesUrl(id, limit), { method: "GET", signal }),
    enabled,
    staleTime: 0,
  });
}

export function useGoalCandidates(id: string, enabled: boolean) {
  return useQuery({
    queryKey: goalCandidatesKey(id),
    queryFn: ({ signal }) => customFetch<GoalSpendCandidateList>(candidatesUrl(id), { method: "GET", signal }),
    enabled,
    staleTime: 0,
  });
}

export const useSpend = () =>
  useMutation({ mutationFn: (v: { id: string; data: GoalSpendBody }) => post<GoalMoveResult>(spendUrl(v.id), v.data) });
export const useAdjust = () =>
  useMutation({ mutationFn: (v: { id: string; data: GoalAdjustBody }) => post<GoalMoveResult>(adjustUrl(v.id), v.data) });
export const useUndo = () =>
  useMutation({ mutationFn: (v: { id: string; moveId: string }) => post<GoalMoveResult>(undoUrl(v.id, v.moveId)) });
