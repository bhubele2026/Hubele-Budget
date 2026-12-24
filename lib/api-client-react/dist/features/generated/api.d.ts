import type { QueryKey, UseMutationOptions, UseMutationResult, UseQueryOptions, UseQueryResult } from "@tanstack/react-query";
import type { AgentAction, AgentActionList, AgentFinding, AgentFindingList, AgentMonitorRunResult, AgentRunList, AmexCardPayoffMode, AmexSummary, AmexSummaryRows, AppliedCorrection, AppliedCorrections, ApplyLearnedRuleRetroactivelyParams, ApplyRetroactivelyResult, ApplyReviewProposalInput, ApplyReviewProposalParams, AvalancheWeekPayInput, AvalancheWeekPayRefusal, AvalancheWeekPayResult, AvalancheWeeklyPicture, AvalancheWeeklyPlan, BankingAutoDone, BankingAutoSortResult, BankingCheckExplain, BankingFlowRows, BankingNeedsYou, BankingPlannedRows, BankingReview, BrainFact, BrainLearnResult, BrainPatchBody, BrainResponse, BrainTeachBody, BudgetDayRows, BudgetLayerLines, BudgetMonthRows, CardPlanReportResponse, CardPlanRules, CardPlanRulesWritten, CardsNeedsYouRows, CategorizationRunResult, CategorizationSettings, CategorizationSettingsInput, CategoryDecision, ConfirmWatchTextVerificationBody, CorrectDecisionInput, CorrectionPreview, CorrectionRefusal, CorrectionUndo, DebtPlan, ForecastResolutionUndoInput, ForecastResolutionUndone, GetAmexNeedsYouRowsParams, GetAmexSummaryParams, GetAmexSummaryRowsParams, GetBankingAutoDoneParams, GetBankingFlowRowsParams, GetBankingNeedsYouParams, GetBankingPlannedRowsParams, GetBankingReviewParams, GetBudgetLayerLinesParams, GetBudgetMonthRowsParams, GetBudgetPictureDayRowsParams, GetGetItBackParams, GetGetItBackRowsParams, GetItBack, GetItBackMark, GetItBackMarkInput, GetItBackRows, GetOnItsWayParams, GetWatchCardPlanRowsParams, GetWatchRecordParams, GetWatchWeekRowsParams, HealthStatus, ImportError, ImportHistory, ImportPreview, ImportRestorePreview, ImportRestoreResult, ImportSummary, ImportWorkbookBody, LearnedRule, ListAgentActionsParams, ListAgentFindingsParams, ListAgentRunsParams, ListCategoryDecisionsParams, ListImportHistoryParams, MappingRuleHistory, OnItsWayRows, OpsJobRetryResult, OpsJobsReport, PreviewWorkbookImportBody, ReplaceTransactionSplitsInput, ReviewProposals, ReviewRefusal, ReviewResolution, RunBankingAutoSortParams, RunCategorizationInput, SetAmexCardPayoffModeBody, SetNotFromChecking200, SetNotFromCheckingBody, StartWatchTextVerificationBody, StartWatchTextVerificationResult, TransactionSplits, UndoDecisionResult, UpdateLearnedRuleInput, UpdateWatchTextMemberBody, UpdateWatchTextsBody, WatchAnswerBody, WatchAskAnswer, WatchAskHistory, WatchAskInput, WatchFinding, WatchFixes, WatchForgetResult, WatchLearned, WatchMorning, WatchRecordResponse, WatchResponse, WatchRunResult, WatchTestTextResult, WatchTextMember, WatchTextMemberList, WatchTexts, WatchWeekReviewResponse, WatchWeekRows, WhatsNewMe, WhatsNewReadInput, WhatsNewReadReport, WhatsNewReadResult } from "./api.schemas";
import { customFetch } from "../../custom-fetch";
import type { ErrorType, BodyType } from "../../custom-fetch";
type AwaitedInput<T> = PromiseLike<T> | T;
type Awaited<O> = O extends AwaitedInput<infer T> ? T : never;
type SecondParameter<T extends (...args: never) => unknown> = Parameters<T>[1];
/**
 * @summary Health check. Always 200 while the process serves; job, AI and SMS
state are reported as booleans and counts (never secrets) and never
fail the check.

 */
export declare const getHealthCheckUrl: () => string;
export declare const healthCheck: (options?: RequestInit) => Promise<HealthStatus>;
export declare const getHealthCheckQueryKey: () => readonly ["/api/healthz"];
export declare const getHealthCheckQueryOptions: <TData = Awaited<ReturnType<typeof healthCheck>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof healthCheck>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof healthCheck>>, TError, TData> & {
    queryKey: QueryKey;
};
export type HealthCheckQueryResult = NonNullable<Awaited<ReturnType<typeof healthCheck>>>;
export type HealthCheckQueryError = ErrorType<unknown>;
/**
 * @summary Health check. Always 200 while the process serves; job, AI and SMS
state are reported as booleans and counts (never secrets) and never
fail the check.

 */
export declare function useHealthCheck<TData = Awaited<ReturnType<typeof healthCheck>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof healthCheck>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary (AI-0, owner only) Job counts per queue and state, plus the 50 most
recent failed jobs. Read straight from the pg-boss tables, so it works
whether or not this instance runs jobs.

 */
export declare const getGetOpsJobsUrl: () => string;
export declare const getOpsJobs: (options?: RequestInit) => Promise<OpsJobsReport>;
export declare const getGetOpsJobsQueryKey: () => readonly ["/api/ops/jobs"];
export declare const getGetOpsJobsQueryOptions: <TData = Awaited<ReturnType<typeof getOpsJobs>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getOpsJobs>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getOpsJobs>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetOpsJobsQueryResult = NonNullable<Awaited<ReturnType<typeof getOpsJobs>>>;
export type GetOpsJobsQueryError = ErrorType<void>;
/**
 * @summary (AI-0, owner only) Job counts per queue and state, plus the 50 most
recent failed jobs. Read straight from the pg-boss tables, so it works
whether or not this instance runs jobs.

 */
export declare function useGetOpsJobs<TData = Awaited<ReturnType<typeof getOpsJobs>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getOpsJobs>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary (AI-0, owner only) Put a failed job back in its queue.
 */
export declare const getRetryOpsJobUrl: (id: string) => string;
export declare const retryOpsJob: (id: string, options?: RequestInit) => Promise<OpsJobRetryResult>;
export declare const getRetryOpsJobMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof retryOpsJob>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof retryOpsJob>>, TError, {
    id: string;
}, TContext>;
export type RetryOpsJobMutationResult = NonNullable<Awaited<ReturnType<typeof retryOpsJob>>>;
export type RetryOpsJobMutationError = ErrorType<void>;
/**
 * @summary (AI-0, owner only) Put a failed job back in its queue.
 */
export declare const useRetryOpsJob: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof retryOpsJob>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof retryOpsJob>>, TError, {
    id: string;
}, TContext>;
/**
 * (AVAL-W) With the weekly cadence: every payment day from today with the
most the forecast says is safe to pay (room), what it pays, where it
goes, the debts it pays off and the debt-free date. The same plan the
forecast puts on the curve. With the monthly cadence: no weeks.

 * @summary The weekly avalanche — each payment day, payoff dates, debt-free date
 */
export declare const getGetAvalancheWeeklyUrl: () => string;
export declare const getAvalancheWeekly: (options?: RequestInit) => Promise<AvalancheWeeklyPlan>;
export declare const getGetAvalancheWeeklyQueryKey: () => readonly ["/api/avalanche/weekly"];
export declare const getGetAvalancheWeeklyQueryOptions: <TData = Awaited<ReturnType<typeof getAvalancheWeekly>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAvalancheWeekly>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAvalancheWeekly>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAvalancheWeeklyQueryResult = NonNullable<Awaited<ReturnType<typeof getAvalancheWeekly>>>;
export type GetAvalancheWeeklyQueryError = ErrorType<unknown>;
/**
 * @summary The weekly avalanche — each payment day, payoff dates, debt-free date
 */
export declare function useGetAvalancheWeekly<TData = Awaited<ReturnType<typeof getAvalancheWeekly>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAvalancheWeekly>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * A read of the SAME weekly plan `/avalanche/weekly` returns (`loadWeeklyAvalanchePlan`): per debt, what it
owes after each payment day (the debts of one week add up to that week's `owedAfter`), the debt's payoff
day, and the first payment day the plan aims the extra at it. Nothing is recomputed. With the monthly
cadence: no weeks and no debts.

 * @summary What each debt owes after each payment day of the weekly plan (for the Debt page's Picture)
 */
export declare const getGetAvalancheWeeklyPictureUrl: () => string;
export declare const getAvalancheWeeklyPicture: (options?: RequestInit) => Promise<AvalancheWeeklyPicture>;
export declare const getGetAvalancheWeeklyPictureQueryKey: () => readonly ["/api/avalanche/weekly/picture"];
export declare const getGetAvalancheWeeklyPictureQueryOptions: <TData = Awaited<ReturnType<typeof getAvalancheWeeklyPicture>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAvalancheWeeklyPicture>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAvalancheWeeklyPicture>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAvalancheWeeklyPictureQueryResult = NonNullable<Awaited<ReturnType<typeof getAvalancheWeeklyPicture>>>;
export type GetAvalancheWeeklyPictureQueryError = ErrorType<unknown>;
/**
 * @summary What each debt owes after each payment day of the weekly plan (for the Debt page's Picture)
 */
export declare function useGetAvalancheWeeklyPicture<TData = Awaited<ReturnType<typeof getAvalancheWeeklyPicture>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAvalancheWeeklyPicture>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Any household member. Only with the weekly cadence, for a payment day in
the current plan that is not answered yet and has something due. In one
transaction: answers the week `matched` (as POST /forecast/resolutions
does, keeping the answers it replaced), lowers each debt the week pays by
its amount exactly as POST /debts/{id}/payments does (a claim
transaction, the balance, the day's history, archived at $0) — except a
debt whose balance comes from the bank, which gets no balance write — and
keeps one record of all of it for the undo. Returns that record and the
fresh weekly plan.

 * @summary (AVAL-W) "We paid it" — close one week of the weekly avalanche and lower each manual debt's balance
 */
export declare const getPayAvalancheWeekUrl: () => string;
export declare const payAvalancheWeek: (avalancheWeekPayInput: AvalancheWeekPayInput, options?: RequestInit) => Promise<AvalancheWeekPayResult>;
export declare const getPayAvalancheWeekMutationOptions: <TError = ErrorType<AvalancheWeekPayRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof payAvalancheWeek>>, TError, {
        data: BodyType<AvalancheWeekPayInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof payAvalancheWeek>>, TError, {
    data: BodyType<AvalancheWeekPayInput>;
}, TContext>;
export type PayAvalancheWeekMutationResult = NonNullable<Awaited<ReturnType<typeof payAvalancheWeek>>>;
export type PayAvalancheWeekMutationBody = BodyType<AvalancheWeekPayInput>;
export type PayAvalancheWeekMutationError = ErrorType<AvalancheWeekPayRefusal>;
/**
 * @summary (AVAL-W) "We paid it" — close one week of the weekly avalanche and lower each manual debt's balance
 */
export declare const usePayAvalancheWeek: <TError = ErrorType<AvalancheWeekPayRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof payAvalancheWeek>>, TError, {
        data: BodyType<AvalancheWeekPayInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof payAvalancheWeek>>, TError, {
    data: BodyType<AvalancheWeekPayInput>;
}, TContext>;
/**
 * Any household member. In one transaction: deletes the week's answer and
restores the answers it replaced (same ids), deletes the claim
transactions, and puts each manual debt's balance, status and as-of and
its day of history back. Refuses, writing nothing, when the record is
already undone (already_undone), its week is more than 14 days ago
(too_late), or a debt's balance or the week's answer changed since
(changed_since).

 * @summary (AVAL-W) Undo one "We paid it", whole and exactly
 */
export declare const getUndoAvalancheWeekPayUrl: (id: string) => string;
export declare const undoAvalancheWeekPay: (id: string, options?: RequestInit) => Promise<AvalancheWeekPayResult>;
export declare const getUndoAvalancheWeekPayMutationOptions: <TError = ErrorType<AvalancheWeekPayRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoAvalancheWeekPay>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof undoAvalancheWeekPay>>, TError, {
    id: string;
}, TContext>;
export type UndoAvalancheWeekPayMutationResult = NonNullable<Awaited<ReturnType<typeof undoAvalancheWeekPay>>>;
export type UndoAvalancheWeekPayMutationError = ErrorType<AvalancheWeekPayRefusal>;
/**
 * @summary (AVAL-W) Undo one "We paid it", whole and exactly
 */
export declare const useUndoAvalancheWeekPay: <TError = ErrorType<AvalancheWeekPayRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoAvalancheWeekPay>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof undoAvalancheWeekPay>>, TError, {
    id: string;
}, TContext>;
/**
 * (Click-in 2) The rows `GET /budget/months/{monthStart}` adds a figure up from, largest first. They come out of the SAME read of the month's ledger (`readBudgetMonthSpend`: one snapshot, one pending/posted pairing, one filing, one split expansion), so `total` equals the figure to the cent: an expense line's `actualAmount` (a refund on it counts nowhere), an income line's, or the sum over the lines asked for. A split row appears once per part. `total` and `count` are for ALL the rows; `rows` holds at most `limit` and `capped` says some were left out. Read-only.
 * @summary The rows behind a Budget figure (Spent, a group, a line, the income chip) for one month
 */
export declare const getGetBudgetMonthRowsUrl: (monthStart: string, params?: GetBudgetMonthRowsParams) => string;
export declare const getBudgetMonthRows: (monthStart: string, params?: GetBudgetMonthRowsParams, options?: RequestInit) => Promise<BudgetMonthRows>;
export declare const getGetBudgetMonthRowsQueryKey: (monthStart: string, params?: GetBudgetMonthRowsParams) => readonly [`/api/budget/months/${string}/rows`, ...GetBudgetMonthRowsParams[]];
export declare const getGetBudgetMonthRowsQueryOptions: <TData = Awaited<ReturnType<typeof getBudgetMonthRows>>, TError = ErrorType<void>>(monthStart: string, params?: GetBudgetMonthRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBudgetMonthRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBudgetMonthRows>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBudgetMonthRowsQueryResult = NonNullable<Awaited<ReturnType<typeof getBudgetMonthRows>>>;
export type GetBudgetMonthRowsQueryError = ErrorType<void>;
/**
 * @summary The rows behind a Budget figure (Spent, a group, a line, the income chip) for one month
 */
export declare function useGetBudgetMonthRows<TData = Awaited<ReturnType<typeof getBudgetMonthRows>>, TError = ErrorType<void>>(monthStart: string, params?: GetBudgetMonthRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBudgetMonthRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Click-in 2) The lines `GET /budget/picture`'s layer figures are summed from, placed by the same `layerOf`: `plan` and `paid` equal the layer's `plan` and `paid` to the cent (`cards` = the minimums and the extra payment together). Read-only.
 * @summary The lines a Funnel layer (or River band) adds up, with plan and paid
 */
export declare const getGetBudgetLayerLinesUrl: (params: GetBudgetLayerLinesParams) => string;
export declare const getBudgetLayerLines: (params: GetBudgetLayerLinesParams, options?: RequestInit) => Promise<BudgetLayerLines>;
export declare const getGetBudgetLayerLinesQueryKey: (params?: GetBudgetLayerLinesParams) => readonly ["/api/budget/picture/layer-lines", ...GetBudgetLayerLinesParams[]];
export declare const getGetBudgetLayerLinesQueryOptions: <TData = Awaited<ReturnType<typeof getBudgetLayerLines>>, TError = ErrorType<void>>(params: GetBudgetLayerLinesParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBudgetLayerLines>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBudgetLayerLines>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBudgetLayerLinesQueryResult = NonNullable<Awaited<ReturnType<typeof getBudgetLayerLines>>>;
export type GetBudgetLayerLinesQueryError = ErrorType<void>;
/**
 * @summary The lines a Funnel layer (or River band) adds up, with plan and paid
 */
export declare function useGetBudgetLayerLines<TData = Awaited<ReturnType<typeof getBudgetLayerLines>>, TError = ErrorType<void>>(params: GetBudgetLayerLinesParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBudgetLayerLines>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Click-in 2) A calendar day is the weekly lines' spending that day on the household spending rule (the change in the week's running figure, net of refunds). The rows are the shares of that same pass dated that day; a refund not netted in full is one labelled `adjustment` row, so `total` is the day's figure to the cent. Read-only.
 * @summary The rows behind one calendar day of the Budget picture
 */
export declare const getGetBudgetPictureDayRowsUrl: (params: GetBudgetPictureDayRowsParams) => string;
export declare const getBudgetPictureDayRows: (params: GetBudgetPictureDayRowsParams, options?: RequestInit) => Promise<BudgetDayRows>;
export declare const getGetBudgetPictureDayRowsQueryKey: (params?: GetBudgetPictureDayRowsParams) => readonly ["/api/budget/picture/day-rows", ...GetBudgetPictureDayRowsParams[]];
export declare const getGetBudgetPictureDayRowsQueryOptions: <TData = Awaited<ReturnType<typeof getBudgetPictureDayRows>>, TError = ErrorType<void>>(params: GetBudgetPictureDayRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBudgetPictureDayRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBudgetPictureDayRows>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBudgetPictureDayRowsQueryResult = NonNullable<Awaited<ReturnType<typeof getBudgetPictureDayRows>>>;
export type GetBudgetPictureDayRowsQueryError = ErrorType<void>;
/**
 * @summary The rows behind one calendar day of the Budget picture
 */
export declare function useGetBudgetPictureDayRows<TData = Awaited<ReturnType<typeof getBudgetPictureDayRows>>, TError = ErrorType<void>>(params: GetBudgetPictureDayRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBudgetPictureDayRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (WP5b) Every recorded change to one mapping rule, newest first:
created, seeded, edited, reordered, deleted, with the rule before and
after, who changed it and the note given. A deleted rule keeps its
history, so this answers for an id that no longer exists; an id from
another household has no entries here. Read-only.

 */
export declare const getGetMappingRuleHistoryUrl: (id: string) => string;
export declare const getMappingRuleHistory: (id: string, options?: RequestInit) => Promise<MappingRuleHistory>;
export declare const getGetMappingRuleHistoryQueryKey: (id: string) => readonly [`/api/mapping-rules/${string}/history`];
export declare const getGetMappingRuleHistoryQueryOptions: <TData = Awaited<ReturnType<typeof getMappingRuleHistory>>, TError = ErrorType<unknown>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getMappingRuleHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getMappingRuleHistory>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetMappingRuleHistoryQueryResult = NonNullable<Awaited<ReturnType<typeof getMappingRuleHistory>>>;
export type GetMappingRuleHistoryQueryError = ErrorType<unknown>;
export declare function useGetMappingRuleHistory<TData = Awaited<ReturnType<typeof getMappingRuleHistory>>, TError = ErrorType<unknown>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getMappingRuleHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * One transaction: deletes the answer and restores the answers POST /forecast/resolutions returned as `replaced` (same ids, statuses, dates, rows and times). Only answers that write could have deleted are accepted, so a Match made on a skipped occurrence un-does to the skip. 400 invalid_restore (not those answers; nothing written), 409 not_found / changed_since (nothing written).
 * @summary (Task 6) Undo one answer exactly — delete it and put back the answers its write replaced
 */
export declare const getUndoForecastResolutionUrl: (id: string) => string;
export declare const undoForecastResolution: (id: string, forecastResolutionUndoInput: ForecastResolutionUndoInput, options?: RequestInit) => Promise<ForecastResolutionUndone>;
export declare const getUndoForecastResolutionMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoForecastResolution>>, TError, {
        id: string;
        data: BodyType<ForecastResolutionUndoInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof undoForecastResolution>>, TError, {
    id: string;
    data: BodyType<ForecastResolutionUndoInput>;
}, TContext>;
export type UndoForecastResolutionMutationResult = NonNullable<Awaited<ReturnType<typeof undoForecastResolution>>>;
export type UndoForecastResolutionMutationBody = BodyType<ForecastResolutionUndoInput>;
export type UndoForecastResolutionMutationError = ErrorType<void>;
/**
 * @summary (Task 6) Undo one answer exactly — delete it and put back the answers its write replaced
 */
export declare const useUndoForecastResolution: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoForecastResolution>>, TError, {
        id: string;
        data: BodyType<ForecastResolutionUndoInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof undoForecastResolution>>, TError, {
    id: string;
    data: BodyType<ForecastResolutionUndoInput>;
}, TContext>;
/**
 * (On its way) The payments a linked card shows that the main checking account's debit has not matched yet (`lib/onItsWay.ts`, the one function that decides it): each is held against checking from the card's date until its debit arrives. Rows are the card's own payment credits, largest first, each signed as the figure counts it: money leaving checking is negative, so `total` is the chip's "On its way −$X". `total` and `count` are for ALL the held rows; `rows` holds at most `limit`. Empty (`total` 0.00, no rows) for a household with nothing on its way. Read-only; no Plaid call.
 * @summary The card payments on their way to checking, listed
 */
export declare const getGetOnItsWayUrl: (params?: GetOnItsWayParams) => string;
export declare const getOnItsWay: (params?: GetOnItsWayParams, options?: RequestInit) => Promise<OnItsWayRows>;
export declare const getGetOnItsWayQueryKey: (params?: GetOnItsWayParams) => readonly ["/api/forecast/on-its-way", ...GetOnItsWayParams[]];
export declare const getGetOnItsWayQueryOptions: <TData = Awaited<ReturnType<typeof getOnItsWay>>, TError = ErrorType<unknown>>(params?: GetOnItsWayParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getOnItsWay>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getOnItsWay>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetOnItsWayQueryResult = NonNullable<Awaited<ReturnType<typeof getOnItsWay>>>;
export type GetOnItsWayQueryError = ErrorType<unknown>;
/**
 * @summary The card payments on their way to checking, listed
 */
export declare function useGetOnItsWay<TData = Awaited<ReturnType<typeof getOnItsWay>>, TError = ErrorType<unknown>>(params?: GetOnItsWayParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getOnItsWay>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Sets or clears the flag on one card payment row. With `notFromChecking: true` the payment is never held as on its way; with `false` it is held again until its debit pairs. Writes the one flag and nothing else. 404 when the row is not a payment credit on one of this household's linked cards.
 * @summary Mark a card payment as paid from somewhere other than checking (or undo that)
 */
export declare const getSetNotFromCheckingUrl: (id: string) => string;
export declare const setNotFromChecking: (id: string, setNotFromCheckingBody: SetNotFromCheckingBody, options?: RequestInit) => Promise<SetNotFromChecking200>;
export declare const getSetNotFromCheckingMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setNotFromChecking>>, TError, {
        id: string;
        data: BodyType<SetNotFromCheckingBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof setNotFromChecking>>, TError, {
    id: string;
    data: BodyType<SetNotFromCheckingBody>;
}, TContext>;
export type SetNotFromCheckingMutationResult = NonNullable<Awaited<ReturnType<typeof setNotFromChecking>>>;
export type SetNotFromCheckingMutationBody = BodyType<SetNotFromCheckingBody>;
export type SetNotFromCheckingMutationError = ErrorType<void>;
/**
 * @summary Mark a card payment as paid from somewhere other than checking (or undo that)
 */
export declare const useSetNotFromChecking: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setNotFromChecking>>, TError, {
        id: string;
        data: BodyType<SetNotFromCheckingBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof setNotFromChecking>>, TError, {
    id: string;
    data: BodyType<SetNotFromCheckingBody>;
}, TContext>;
/**
 * Stored in settings.preferences.amexCardPayoffMode (server-owned: a settings save never writes or clears it). `null` clears the choice and the default from the card's debt row applies (no active debt → in_full; an active debt with an APR or a minimum → debt_plan). Answers the card's resolved mode.
 * @summary (F1) Say how one Amex card is paid — in full by the everyday hook, or on the debt plan (household owner only)
 */
export declare const getSetAmexCardPayoffModeUrl: (accountId: string) => string;
export declare const setAmexCardPayoffMode: (accountId: string, setAmexCardPayoffModeBody: SetAmexCardPayoffModeBody, options?: RequestInit) => Promise<AmexCardPayoffMode>;
export declare const getSetAmexCardPayoffModeMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setAmexCardPayoffMode>>, TError, {
        accountId: string;
        data: BodyType<SetAmexCardPayoffModeBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof setAmexCardPayoffMode>>, TError, {
    accountId: string;
    data: BodyType<SetAmexCardPayoffModeBody>;
}, TContext>;
export type SetAmexCardPayoffModeMutationResult = NonNullable<Awaited<ReturnType<typeof setAmexCardPayoffMode>>>;
export type SetAmexCardPayoffModeMutationBody = BodyType<SetAmexCardPayoffModeBody>;
export type SetAmexCardPayoffModeMutationError = ErrorType<void>;
/**
 * @summary (F1) Say how one Amex card is paid — in full by the everyday hook, or on the debt plan (household owner only)
 */
export declare const useSetAmexCardPayoffMode: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setAmexCardPayoffMode>>, TError, {
        accountId: string;
        data: BodyType<SetAmexCardPayoffModeBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof setAmexCardPayoffMode>>, TError, {
    accountId: string;
    data: BodyType<SetAmexCardPayoffModeBody>;
}, TContext>;
/**
 * (S5) One Amex card (`accountId` = its Plaid account_id) or every Amex card ("all", debt-linked cards included) over [from, to] (household America/Chicago days). `owed` is GET /amex/anchor's own answer (with ?accountId= for one card; the combined anchor for "all") — null when unknown, never 0. Every row on the card(s) dated in the period is in exactly one bucket (`classifyCardCredit`, the rule the weekly payoff bills with): purchases (filed or not), otherCharges, refunds, payments, otherCredits, or notMine (rows the owner marked "not mine", which the payoff leaves out). A pending row its posted row replaced is counted once, on the posted row. For a card's billing window, purchases − refunds = that card's `weekCharges` on GET /amex/weekly-payoff. planLink: the card's debt on the payoff plan, or the everyday hook that pays it (its payoff for the period holding `to`), or none. Read-only.
 * @summary One Amex card's period (or every Amex card's) — owed, purchases, payments and credits apart, and what was not in the plan
 */
export declare const getGetAmexSummaryUrl: (params: GetAmexSummaryParams) => string;
export declare const getAmexSummary: (params: GetAmexSummaryParams, options?: RequestInit) => Promise<AmexSummary>;
export declare const getGetAmexSummaryQueryKey: (params?: GetAmexSummaryParams) => readonly ["/api/amex/summary", ...GetAmexSummaryParams[]];
export declare const getGetAmexSummaryQueryOptions: <TData = Awaited<ReturnType<typeof getAmexSummary>>, TError = ErrorType<void>>(params: GetAmexSummaryParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexSummary>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAmexSummary>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAmexSummaryQueryResult = NonNullable<Awaited<ReturnType<typeof getAmexSummary>>>;
export type GetAmexSummaryQueryError = ErrorType<void>;
/**
 * @summary One Amex card's period (or every Amex card's) — owed, purchases, payments and credits apart, and what was not in the plan
 */
export declare function useGetAmexSummary<TData = Awaited<ReturnType<typeof getAmexSummary>>, TError = ErrorType<void>>(params: GetAmexSummaryParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexSummary>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Click-in 1) The rows a figure on GET /amex/summary is made of, largest first. They come out of the SAME classification pass the summary tallies (`classifyCardRows`), so `total` and `count` equal the summary's `purchases` / `payments` / `refunds` for the same card and period (or the day's entry in `purchasesByDay`, or the summary of that one day) to the cent. `total` and `count` are for ALL matching rows; `rows` holds at most `limit` of them and `capped` says some were left out. Read-only.
 * @summary The rows behind one of the Amex summary's figures — purchases, payments or refunds, for the period or one day of it
 */
export declare const getGetAmexSummaryRowsUrl: (params: GetAmexSummaryRowsParams) => string;
export declare const getAmexSummaryRows: (params: GetAmexSummaryRowsParams, options?: RequestInit) => Promise<AmexSummaryRows>;
export declare const getGetAmexSummaryRowsQueryKey: (params?: GetAmexSummaryRowsParams) => readonly ["/api/amex/summary/rows", ...GetAmexSummaryRowsParams[]];
export declare const getGetAmexSummaryRowsQueryOptions: <TData = Awaited<ReturnType<typeof getAmexSummaryRows>>, TError = ErrorType<void>>(params: GetAmexSummaryRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexSummaryRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAmexSummaryRows>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAmexSummaryRowsQueryResult = NonNullable<Awaited<ReturnType<typeof getAmexSummaryRows>>>;
export type GetAmexSummaryRowsQueryError = ErrorType<void>;
/**
 * @summary The rows behind one of the Amex summary's figures — purchases, payments or refunds, for the period or one day of it
 */
export declare function useGetAmexSummaryRows<TData = Awaited<ReturnType<typeof getAmexSummaryRows>>, TError = ErrorType<void>>(params: GetAmexSummaryRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexSummaryRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Click-in 2) The charges on a card's own ledger that wait for a match or a category: the very ids `countNeedsYouSplit` counts `card` from (the spine's `reviewCountCard`), listed largest first. `count` equals the chip. `total` is the signed sum of the amounts, money out negative. Read-only.
 * @summary The card charges behind Cards' "needs you" chip
 */
export declare const getGetAmexNeedsYouRowsUrl: (params?: GetAmexNeedsYouRowsParams) => string;
export declare const getAmexNeedsYouRows: (params?: GetAmexNeedsYouRowsParams, options?: RequestInit) => Promise<CardsNeedsYouRows>;
export declare const getGetAmexNeedsYouRowsQueryKey: (params?: GetAmexNeedsYouRowsParams) => readonly ["/api/amex/needs-you-rows", ...GetAmexNeedsYouRowsParams[]];
export declare const getGetAmexNeedsYouRowsQueryOptions: <TData = Awaited<ReturnType<typeof getAmexNeedsYouRows>>, TError = ErrorType<unknown>>(params?: GetAmexNeedsYouRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexNeedsYouRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAmexNeedsYouRows>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAmexNeedsYouRowsQueryResult = NonNullable<Awaited<ReturnType<typeof getAmexNeedsYouRows>>>;
export type GetAmexNeedsYouRowsQueryError = ErrorType<unknown>;
/**
 * @summary The card charges behind Cards' "needs you" chip
 */
export declare function useGetAmexNeedsYouRows<TData = Awaited<ReturnType<typeof getAmexNeedsYouRows>>, TError = ErrorType<unknown>>(params?: GetAmexNeedsYouRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexNeedsYouRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Reads and checks a workbook and says what importing it would add and replace. Writes nothing.
 */
export declare const getPreviewWorkbookImportUrl: () => string;
export declare const previewWorkbookImport: (previewWorkbookImportBody: PreviewWorkbookImportBody, options?: RequestInit) => Promise<ImportPreview>;
export declare const getPreviewWorkbookImportMutationOptions: <TError = ErrorType<ImportError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof previewWorkbookImport>>, TError, {
        data: BodyType<PreviewWorkbookImportBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof previewWorkbookImport>>, TError, {
    data: BodyType<PreviewWorkbookImportBody>;
}, TContext>;
export type PreviewWorkbookImportMutationResult = NonNullable<Awaited<ReturnType<typeof previewWorkbookImport>>>;
export type PreviewWorkbookImportMutationBody = BodyType<PreviewWorkbookImportBody>;
export type PreviewWorkbookImportMutationError = ErrorType<ImportError>;
/**
 * @summary Reads and checks a workbook and says what importing it would add and replace. Writes nothing.
 */
export declare const usePreviewWorkbookImport: <TError = ErrorType<ImportError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof previewWorkbookImport>>, TError, {
        data: BodyType<PreviewWorkbookImportBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof previewWorkbookImport>>, TError, {
    data: BodyType<PreviewWorkbookImportBody>;
}, TContext>;
/**
 * @summary Replaces the caller's workbook data with the file's. Requires the confirmation from a preview of the same file.
 */
export declare const getImportWorkbookUrl: () => string;
export declare const importWorkbook: (importWorkbookBody: ImportWorkbookBody, options?: RequestInit) => Promise<ImportSummary>;
export declare const getImportWorkbookMutationOptions: <TError = ErrorType<ImportError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof importWorkbook>>, TError, {
        data: BodyType<ImportWorkbookBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof importWorkbook>>, TError, {
    data: BodyType<ImportWorkbookBody>;
}, TContext>;
export type ImportWorkbookMutationResult = NonNullable<Awaited<ReturnType<typeof importWorkbook>>>;
export type ImportWorkbookMutationBody = BodyType<ImportWorkbookBody>;
export type ImportWorkbookMutationError = ErrorType<ImportError>;
/**
 * @summary Replaces the caller's workbook data with the file's. Requires the confirmation from a preview of the same file.
 */
export declare const useImportWorkbook: <TError = ErrorType<ImportError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof importWorkbook>>, TError, {
        data: BodyType<ImportWorkbookBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof importWorkbook>>, TError, {
    data: BodyType<ImportWorkbookBody>;
}, TContext>;
/**
 * @summary The caller's workbook imports, newest first (at most 20), each with whether it can be restored.
 */
export declare const getListImportHistoryUrl: (params?: ListImportHistoryParams) => string;
export declare const listImportHistory: (params?: ListImportHistoryParams, options?: RequestInit) => Promise<ImportHistory>;
export declare const getListImportHistoryQueryKey: (params?: ListImportHistoryParams) => readonly ["/api/import/history", ...ListImportHistoryParams[]];
export declare const getListImportHistoryQueryOptions: <TData = Awaited<ReturnType<typeof listImportHistory>>, TError = ErrorType<unknown>>(params?: ListImportHistoryParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listImportHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listImportHistory>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListImportHistoryQueryResult = NonNullable<Awaited<ReturnType<typeof listImportHistory>>>;
export type ListImportHistoryQueryError = ErrorType<unknown>;
/**
 * @summary The caller's workbook imports, newest first (at most 20), each with whether it can be restored.
 */
export declare function useListImportHistory<TData = Awaited<ReturnType<typeof listImportHistory>>, TError = ErrorType<unknown>>(params?: ListImportHistoryParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listImportHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary What restoring this import would put back and remove, or why it cannot (changes since it would be lost). Reads only.
 */
export declare const getGetImportRestorePreviewUrl: (snapshotId: string) => string;
export declare const getImportRestorePreview: (snapshotId: string, options?: RequestInit) => Promise<ImportRestorePreview>;
export declare const getGetImportRestorePreviewQueryKey: (snapshotId: string) => readonly [`/api/import/snapshots/${string}/restore-preview`];
export declare const getGetImportRestorePreviewQueryOptions: <TData = Awaited<ReturnType<typeof getImportRestorePreview>>, TError = ErrorType<ImportError>>(snapshotId: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getImportRestorePreview>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getImportRestorePreview>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetImportRestorePreviewQueryResult = NonNullable<Awaited<ReturnType<typeof getImportRestorePreview>>>;
export type GetImportRestorePreviewQueryError = ErrorType<ImportError>;
/**
 * @summary What restoring this import would put back and remove, or why it cannot (changes since it would be lost). Reads only.
 */
export declare function useGetImportRestorePreview<TData = Awaited<ReturnType<typeof getImportRestorePreview>>, TError = ErrorType<ImportError>>(snapshotId: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getImportRestorePreview>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Puts back the caller's data from before this import. Refused, with nothing written, when it would lose anything.
 */
export declare const getRestoreImportSnapshotUrl: (snapshotId: string) => string;
export declare const restoreImportSnapshot: (snapshotId: string, options?: RequestInit) => Promise<ImportRestoreResult>;
export declare const getRestoreImportSnapshotMutationOptions: <TError = ErrorType<ImportError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof restoreImportSnapshot>>, TError, {
        snapshotId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof restoreImportSnapshot>>, TError, {
    snapshotId: string;
}, TContext>;
export type RestoreImportSnapshotMutationResult = NonNullable<Awaited<ReturnType<typeof restoreImportSnapshot>>>;
export type RestoreImportSnapshotMutationError = ErrorType<ImportError>;
/**
 * @summary Puts back the caller's data from before this import. Refused, with nothing written, when it would lose anything.
 */
export declare const useRestoreImportSnapshot: <TError = ErrorType<ImportError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof restoreImportSnapshot>>, TError, {
        snapshotId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof restoreImportSnapshot>>, TError, {
    snapshotId: string;
}, TContext>;
/**
 * `read` = the note ids the signed-in person pressed "I've read this" on (only ids H2 still ships). `from` = the first note day that needs their click: the first must-read note (READ_CLICK_FROM), or the day after they joined the household when that is later — a new member is never handed notes from before they had H2. Never anyone else's reads.
 * @summary (WN) The notes this person has read, and where their click starts
 */
export declare const getGetWhatsNewMeUrl: () => string;
export declare const getWhatsNewMe: (options?: RequestInit) => Promise<WhatsNewMe>;
export declare const getGetWhatsNewMeQueryKey: () => readonly ["/api/whats-new/me"];
export declare const getGetWhatsNewMeQueryOptions: <TData = Awaited<ReturnType<typeof getWhatsNewMe>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWhatsNewMe>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWhatsNewMe>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWhatsNewMeQueryResult = NonNullable<Awaited<ReturnType<typeof getWhatsNewMe>>>;
export type GetWhatsNewMeQueryError = ErrorType<unknown>;
/**
 * @summary (WN) The notes this person has read, and where their click starts
 */
export declare function useGetWhatsNewMe<TData = Awaited<ReturnType<typeof getWhatsNewMe>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWhatsNewMe>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * One row per person per note. A repeat changes nothing and keeps the first read time. A well-formed id H2 does not ship (an older bundle) is dropped, never refused. Moves no money and no figure.
 * @summary (WN) Record "I've read this" for the signed-in person
 */
export declare const getMarkWhatsNewReadUrl: () => string;
export declare const markWhatsNewRead: (whatsNewReadInput: WhatsNewReadInput, options?: RequestInit) => Promise<WhatsNewReadResult>;
export declare const getMarkWhatsNewReadMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof markWhatsNewRead>>, TError, {
        data: BodyType<WhatsNewReadInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof markWhatsNewRead>>, TError, {
    data: BodyType<WhatsNewReadInput>;
}, TContext>;
export type MarkWhatsNewReadMutationResult = NonNullable<Awaited<ReturnType<typeof markWhatsNewRead>>>;
export type MarkWhatsNewReadMutationBody = BodyType<WhatsNewReadInput>;
export type MarkWhatsNewReadMutationError = ErrorType<void>;
/**
 * @summary (WN) Record "I've read this" for the signed-in person
 */
export declare const useMarkWhatsNewRead: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof markWhatsNewRead>>, TError, {
        data: BodyType<WhatsNewReadInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof markWhatsNewRead>>, TError, {
    data: BodyType<WhatsNewReadInput>;
}, TContext>;
/**
 * For every must-read note, each other person in the household it is theirs to read (their start is on or before its day) and when they pressed "I've read this" (null = not yet). The owner is never listed. Names are first names only, never an email; "Household member" when no name is known. A member gets 403.
 * @summary (WN) Who else in the household has read each note (owner only)
 */
export declare const getGetWhatsNewReadsUrl: () => string;
export declare const getWhatsNewReads: (options?: RequestInit) => Promise<WhatsNewReadReport>;
export declare const getGetWhatsNewReadsQueryKey: () => readonly ["/api/whats-new/reads"];
export declare const getGetWhatsNewReadsQueryOptions: <TData = Awaited<ReturnType<typeof getWhatsNewReads>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWhatsNewReads>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWhatsNewReads>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWhatsNewReadsQueryResult = NonNullable<Awaited<ReturnType<typeof getWhatsNewReads>>>;
export type GetWhatsNewReadsQueryError = ErrorType<void>;
/**
 * @summary (WN) Who else in the household has read each note (owner only)
 */
export declare function useGetWhatsNewReads<TData = Awaited<ReturnType<typeof getWhatsNewReads>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWhatsNewReads>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Answers from read-only tools scoped to the caller's household. With AI on, a model reads the tools and writes a short answer, and code checks every figure, date and count in it against the tool results before it is returned (one retry, then the fixed answerer). With AI off, capped out, or the answer unverified, the fixed answerer replies (`mode: fixed`; `capped` is true when the daily AI cap stopped the model). Moves no money. One question per 3 seconds per person (429 with Retry-After).
 * @summary (W5) Ask H2 a question about the household's money
 */
export declare const getAskWatchUrl: () => string;
export declare const askWatch: (watchAskInput: WatchAskInput, options?: RequestInit) => Promise<WatchAskAnswer>;
export declare const getAskWatchMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof askWatch>>, TError, {
        data: BodyType<WatchAskInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof askWatch>>, TError, {
    data: BodyType<WatchAskInput>;
}, TContext>;
export type AskWatchMutationResult = NonNullable<Awaited<ReturnType<typeof askWatch>>>;
export type AskWatchMutationBody = BodyType<WatchAskInput>;
export type AskWatchMutationError = ErrorType<void>;
/**
 * @summary (W5) Ask H2 a question about the household's money
 */
export declare const useAskWatch: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof askWatch>>, TError, {
        data: BodyType<WatchAskInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof askWatch>>, TError, {
    data: BodyType<WatchAskInput>;
}, TContext>;
/**
 * Only this person's, in this household, newest first. Read-only.
 * @summary (W5) The signed-in person's last 20 questions and answers
 */
export declare const getGetWatchAskHistoryUrl: () => string;
export declare const getWatchAskHistory: (options?: RequestInit) => Promise<WatchAskHistory>;
export declare const getGetWatchAskHistoryQueryKey: () => readonly ["/api/watch/ask/history"];
export declare const getGetWatchAskHistoryQueryOptions: <TData = Awaited<ReturnType<typeof getWatchAskHistory>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchAskHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchAskHistory>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchAskHistoryQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchAskHistory>>>;
export type GetWatchAskHistoryQueryError = ErrorType<unknown>;
/**
 * @summary (W5) The signed-in person's last 20 questions and answers
 */
export declare function useGetWatchAskHistory<TData = Awaited<ReturnType<typeof getWatchAskHistory>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchAskHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary The debt plan — strategies, debt-free range, milestones, planned vs confirmed
 */
export declare const getGetDebtPlanUrl: () => string;
export declare const getDebtPlan: (options?: RequestInit) => Promise<DebtPlan>;
export declare const getGetDebtPlanQueryKey: () => readonly ["/api/debt-plan"];
export declare const getGetDebtPlanQueryOptions: <TData = Awaited<ReturnType<typeof getDebtPlan>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getDebtPlan>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getDebtPlan>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetDebtPlanQueryResult = NonNullable<Awaited<ReturnType<typeof getDebtPlan>>>;
export type GetDebtPlanQueryError = ErrorType<unknown>;
/**
 * @summary The debt plan — strategies, debt-free range, milestones, planned vs confirmed
 */
export declare function useGetDebtPlan<TData = Awaited<ReturnType<typeof getDebtPlan>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getDebtPlan>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (S4) One bank account over [from, to] (household America/Chicago days). balance and cashFlow are the bank register's (GET /transactions/ledger for the same account and range: cashFlow = its totals, balance.end = its balanceEnd, to the cent). Every row the register counts in the range is placed in exactly one place, first rule wins: confirmed by the household (matched / partial) → amountDifference (partial, or off by more than max($1, 1%)), else timingDifference (more than 3 days), else asPlanned; marked not in the plan → confirmedUnplanned; a pair waiting for review → uncertain (needs_review); the forecast counted it as paying a plan → the same split as confirmed; a suggestion only → uncertain (suggested_match); before the comparison window, after today, or an account the forecast does not read → uncertain (not_compared); else unmatched, by kind. "Not this" never decides a row, and the unplanned flag or a missing category is only shown, never a rule. reconciliation.unexplained = (Σ buckets' net + asPlanned.net) − cashFlow.net, always "0.00". A pending row its posted row replaced is not placed (cashFlow.supersededExcluded) and its answer carries to the posted row. With `bucket`, `page` lists that bucket's rows (largest first) from `cursor`. Read-only.
 * @summary Banking review — one bank account's period, and what was not in the plan
 */
export declare const getGetBankingReviewUrl: (params: GetBankingReviewParams) => string;
export declare const getBankingReview: (params: GetBankingReviewParams, options?: RequestInit) => Promise<BankingReview>;
export declare const getGetBankingReviewQueryKey: (params?: GetBankingReviewParams) => readonly ["/api/banking/review", ...GetBankingReviewParams[]];
export declare const getGetBankingReviewQueryOptions: <TData = Awaited<ReturnType<typeof getBankingReview>>, TError = ErrorType<void>>(params: GetBankingReviewParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingReview>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBankingReview>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBankingReviewQueryResult = NonNullable<Awaited<ReturnType<typeof getBankingReview>>>;
export type GetBankingReviewQueryError = ErrorType<void>;
/**
 * @summary Banking review — one bank account's period, and what was not in the plan
 */
export declare function useGetBankingReview<TData = Awaited<ReturnType<typeof getBankingReview>>, TError = ErrorType<void>>(params: GetBankingReviewParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingReview>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Click-in 2) The rows `GET /banking/review`'s `cashFlow.moneyIn` / `moneyOut` are summed from: the same ledger SQL (the same register, overrides and filter), listed, largest first. `total` equals the figure to the cent; `count` and `total` are for ALL the rows, `rows` the largest `limit`. Read-only.
 * @summary The rows behind Banking's In or Out figure for a period
 */
export declare const getGetBankingFlowRowsUrl: (params: GetBankingFlowRowsParams) => string;
export declare const getBankingFlowRows: (params: GetBankingFlowRowsParams, options?: RequestInit) => Promise<BankingFlowRows>;
export declare const getGetBankingFlowRowsQueryKey: (params?: GetBankingFlowRowsParams) => readonly ["/api/banking/flow-rows", ...GetBankingFlowRowsParams[]];
export declare const getGetBankingFlowRowsQueryOptions: <TData = Awaited<ReturnType<typeof getBankingFlowRows>>, TError = ErrorType<void>>(params: GetBankingFlowRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingFlowRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBankingFlowRows>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBankingFlowRowsQueryResult = NonNullable<Awaited<ReturnType<typeof getBankingFlowRows>>>;
export type GetBankingFlowRowsQueryError = ErrorType<void>;
/**
 * @summary The rows behind Banking's In or Out figure for a period
 */
export declare function useGetBankingFlowRows<TData = Awaited<ReturnType<typeof getBankingFlowRows>>, TError = ErrorType<void>>(params: GetBankingFlowRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingFlowRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Click-in 2) The month's planned items `GET /banking/review`'s `plannedMonth` counts a chip from (done, skipped, not in, late), from the same placing (`classifyPlannedMonth`): `count` equals the chip. `total` is the signed sum of the planned amounts. Empty for an account that has no plan. Read-only.
 * @summary The planned items behind a chip on Banking's Planned card
 */
export declare const getGetBankingPlannedRowsUrl: (params: GetBankingPlannedRowsParams) => string;
export declare const getBankingPlannedRows: (params: GetBankingPlannedRowsParams, options?: RequestInit) => Promise<BankingPlannedRows>;
export declare const getGetBankingPlannedRowsQueryKey: (params?: GetBankingPlannedRowsParams) => readonly ["/api/banking/planned-rows", ...GetBankingPlannedRowsParams[]];
export declare const getGetBankingPlannedRowsQueryOptions: <TData = Awaited<ReturnType<typeof getBankingPlannedRows>>, TError = ErrorType<void>>(params: GetBankingPlannedRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingPlannedRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBankingPlannedRows>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBankingPlannedRowsQueryResult = NonNullable<Awaited<ReturnType<typeof getBankingPlannedRows>>>;
export type GetBankingPlannedRowsQueryError = ErrorType<void>;
/**
 * @summary The planned items behind a chip on Banking's Planned card
 */
export declare function useGetBankingPlannedRows<TData = Awaited<ReturnType<typeof getBankingPlannedRows>>, TError = ErrorType<void>>(params: GetBankingPlannedRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingPlannedRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * After the bank auto-sort did what it was sure of: `match` items are the bank rows still waiting for a match (exactly what the Review badge counts: this household month, the forecast's account, in the forecast, no deciding answer); `category` items are the categorization review queue, one per charge. A charge on both is one `match` item whose reason mentions the category. `count` is the figure every badge shows (the spine's reviewCount, GET /forecast/review-count, the banking review's badgeCount). Items are newest first and capped at `limit`; `truncated` says when the cap cut the list (otherwise count = items.length). A match suggestion's `planOccurrenceId` is `<recurringItemId>|<occurrenceDate>` (answer it with POST /forecast/resolutions); a category suggestion's `reviewItemId` is the queue decision (POST /categorization/review/{decisionId}/accept). Read-only.
 * @summary (BANK-AUTO) The one list — every charge H2 still needs a person for, and the one count
 */
export declare const getGetBankingNeedsYouUrl: (params?: GetBankingNeedsYouParams) => string;
export declare const getBankingNeedsYou: (params?: GetBankingNeedsYouParams, options?: RequestInit) => Promise<BankingNeedsYou>;
export declare const getGetBankingNeedsYouQueryKey: (params?: GetBankingNeedsYouParams) => readonly ["/api/banking/needs-you", ...GetBankingNeedsYouParams[]];
export declare const getGetBankingNeedsYouQueryOptions: <TData = Awaited<ReturnType<typeof getBankingNeedsYou>>, TError = ErrorType<void>>(params?: GetBankingNeedsYouParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingNeedsYou>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBankingNeedsYou>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBankingNeedsYouQueryResult = NonNullable<Awaited<ReturnType<typeof getBankingNeedsYou>>>;
export type GetBankingNeedsYouQueryError = ErrorType<void>;
/**
 * @summary (BANK-AUTO) The one list — every charge H2 still needs a person for, and the one count
 */
export declare function useGetBankingNeedsYou<TData = Awaited<ReturnType<typeof getBankingNeedsYou>>, TError = ErrorType<void>>(params?: GetBankingNeedsYouParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingNeedsYou>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Automatic matches still stored and promotions not undone, made on or after `since` (household days), newest first, at most 100 listed. Undo a match with POST /forecast/resolutions/{undoId}/undo and `{ "restore": [] }` (it also tells the auto-sort never to match that row again); undo a category with POST /category-decisions/{undoId}/undo (the charge goes back to the review queue). Read-only.
 * @summary (BANK-AUTO) What the auto-sort matched and categorized, each with its undo id
 */
export declare const getGetBankingAutoDoneUrl: (params?: GetBankingAutoDoneParams) => string;
export declare const getBankingAutoDone: (params?: GetBankingAutoDoneParams, options?: RequestInit) => Promise<BankingAutoDone>;
export declare const getGetBankingAutoDoneQueryKey: (params?: GetBankingAutoDoneParams) => readonly ["/api/banking/auto-done", ...GetBankingAutoDoneParams[]];
export declare const getGetBankingAutoDoneQueryOptions: <TData = Awaited<ReturnType<typeof getBankingAutoDone>>, TError = ErrorType<void>>(params?: GetBankingAutoDoneParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingAutoDone>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBankingAutoDone>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBankingAutoDoneQueryResult = NonNullable<Awaited<ReturnType<typeof getBankingAutoDone>>>;
export type GetBankingAutoDoneQueryError = ErrorType<void>;
/**
 * @summary (BANK-AUTO) What the auto-sort matched and categorized, each with its undo id
 */
export declare function useGetBankingAutoDone<TData = Awaited<ReturnType<typeof getBankingAutoDone>>, TError = ErrorType<void>>(params?: GetBankingAutoDoneParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingAutoDone>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Matches every bank row H2 is sure of — the forecast ledger paired it with exactly one plan occurrence unambiguously, or it has exactly one high-confidence open plan no other waiting row wants — on the forecast's account, dated through today, not pending, with no answer on it, its plan or the pair, never handed back by a person and not in a closed month: a `matched` answer with source "auto". Never a partial, an ignore or an ambiguous row. Then files each provisional category the household's own hand filings of the merchant agree with (at least two, all the same category; never a transfer, a card or debt payment, or a pick against the money's direction). Idempotent. `dryRun=1` reports what it would do and writes nothing.
 * @summary (BANK-AUTO) Sort the household's bank rows now (owner only); it also runs after every bank sync
 */
export declare const getRunBankingAutoSortUrl: (params?: RunBankingAutoSortParams) => string;
export declare const runBankingAutoSort: (params?: RunBankingAutoSortParams, options?: RequestInit) => Promise<BankingAutoSortResult>;
export declare const getRunBankingAutoSortMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runBankingAutoSort>>, TError, {
        params?: RunBankingAutoSortParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof runBankingAutoSort>>, TError, {
    params?: RunBankingAutoSortParams;
}, TContext>;
export type RunBankingAutoSortMutationResult = NonNullable<Awaited<ReturnType<typeof runBankingAutoSort>>>;
export type RunBankingAutoSortMutationError = ErrorType<void>;
/**
 * @summary (BANK-AUTO) Sort the household's bank rows now (owner only); it also runs after every bank sync
 */
export declare const useRunBankingAutoSort: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runBankingAutoSort>>, TError, {
        params?: RunBankingAutoSortParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof runBankingAutoSort>>, TError, {
    params?: RunBankingAutoSortParams;
}, TContext>;
/**
 * (T2) The forecast checking account's last balance check (the record a manual Sync stored) and what H2 holds about it: the previous reading, the bank's figure and what H2 expected; the bank rows the check counted between the two readings; pending deposits its rules left out and deposits they added; rows H2 recorded itself (no Plaid account: counted in H2's balance, left out of the check); rows that arrived after the check; today's balance and the reading under it; and a verdict — late_rows_tie (resolved_since), manual_rows_match (the rows H2 recorded itself add up to the difference), unknown, or null when there is no difference to explain. `check` is GET /banking/review's balanceCheck for the same account. Each row list holds at most 200 rows. No Plaid call, no write: nothing here clears or changes the check.
 * @summary Review difference — the last balance check, explained (read-only)
 */
export declare const getGetBankingCheckExplainUrl: () => string;
export declare const getBankingCheckExplain: (options?: RequestInit) => Promise<BankingCheckExplain>;
export declare const getGetBankingCheckExplainQueryKey: () => readonly ["/api/banking/check-explain"];
export declare const getGetBankingCheckExplainQueryOptions: <TData = Awaited<ReturnType<typeof getBankingCheckExplain>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingCheckExplain>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBankingCheckExplain>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBankingCheckExplainQueryResult = NonNullable<Awaited<ReturnType<typeof getBankingCheckExplain>>>;
export type GetBankingCheckExplainQueryError = ErrorType<unknown>;
/**
 * @summary Review difference — the last balance check, explained (read-only)
 */
export declare function useGetBankingCheckExplain<TData = Awaited<ReturnType<typeof getBankingCheckExplain>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBankingCheckExplain>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (F2) Read-only proposals for the household owner to apply himself with an existing app action (Review "mark matched" — POST /forecast/resolutions; Categories "change" — PATCH /transactions/{id}). Each stands on evidence the rows carry, never a merchant name alone and never a blanket rule. loan_payment: Plaid LOAN_PAYMENTS (not a card) rows nobody filed as a payment; rows on one account paying the same amount (within max($1, 1%)) are one series, proposed as the payment of exactly one active bill (a distinctive word of its name or its category's name in a description, and within max($25, 25%) of its amount) or debt (its name, and at least its minimum). transfer: TRANSFER_OUT_SAVINGS / ACCOUNT_TRANSFER rows counted as spending under an expense category (no person-to-person rail). bill_match: an unfiled row the forecast only suggests for a bill. income_category: a credit under an expense category, Plaid primary INCOME, pairing with exactly one active income plan (name and amount). A row is in one proposal at most. Largest first, at most 50; at most 20 rows listed per item. Household America/Chicago dates. A member gets 403 owner_only.
 * @summary Proposed fixes — evidence-backed corrections over the last 120 days (owner only; writes nothing)
 */
export declare const getGetReviewProposalsUrl: () => string;
export declare const getReviewProposals: (options?: RequestInit) => Promise<ReviewProposals>;
export declare const getGetReviewProposalsQueryKey: () => readonly ["/api/review/proposals"];
export declare const getGetReviewProposalsQueryOptions: <TData = Awaited<ReturnType<typeof getReviewProposals>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getReviewProposals>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getReviewProposals>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetReviewProposalsQueryResult = NonNullable<Awaited<ReturnType<typeof getReviewProposals>>>;
export type GetReviewProposalsQueryError = ErrorType<void>;
/**
 * @summary Proposed fixes — evidence-backed corrections over the last 120 days (owner only; writes nothing)
 */
export declare function useGetReviewProposals<TData = Awaited<ReturnType<typeof getReviewProposals>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getReviewProposals>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary (Q2) The fixes the owner applied, newest first (at most 20; owner only)
 */
export declare const getListAppliedReviewProposalsUrl: () => string;
export declare const listAppliedReviewProposals: (options?: RequestInit) => Promise<AppliedCorrections>;
export declare const getListAppliedReviewProposalsQueryKey: () => readonly ["/api/review/proposals/applied"];
export declare const getListAppliedReviewProposalsQueryOptions: <TData = Awaited<ReturnType<typeof listAppliedReviewProposals>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAppliedReviewProposals>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listAppliedReviewProposals>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListAppliedReviewProposalsQueryResult = NonNullable<Awaited<ReturnType<typeof listAppliedReviewProposals>>>;
export type ListAppliedReviewProposalsQueryError = ErrorType<void>;
/**
 * @summary (Q2) The fixes the owner applied, newest first (at most 20; owner only)
 */
export declare function useListAppliedReviewProposals<TData = Awaited<ReturnType<typeof listAppliedReviewProposals>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAppliedReviewProposals>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * The proposal is recomputed and must be the one the owner saw: the body echoes its proposalHash and the ids of its listed rows (a truncated proposal applies to the rows it lists). income_category and transfer file every row under the target category through the user-decision path (the row locked, a user decision with its flags before and after); loan_payment also does (when the proposal names a category) and marks each row matched to its occurrence; bill_match marks it matched. An occurrence two rows would answer goes to the row dated nearest it. Merchant memory learns once per fix, sign-aware. Every category goes through the direction guard. One record keeps everything the undo needs. dryRun=1 writes nothing and answers each row before and after, the answers the fix would replace, and the figures before and after — this week's and this month's breakdown (actual, known, unresolved), the Budget months the rows fall in, and the Banking review's buckets (before only; see limitations) — read by the same builders as the screens, through the plan the apply writes.
 * @summary (Q2) Apply one proposed fix in one transaction — or, with dryRun=1, show what it would change (owner only)
 */
export declare const getApplyReviewProposalUrl: (key: string, params?: ApplyReviewProposalParams) => string;
export declare const applyReviewProposal: (key: string, applyReviewProposalInput: ApplyReviewProposalInput, params?: ApplyReviewProposalParams, options?: RequestInit) => Promise<CorrectionPreview | AppliedCorrection>;
export declare const getApplyReviewProposalMutationOptions: <TError = ErrorType<void | CorrectionRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof applyReviewProposal>>, TError, {
        key: string;
        data: BodyType<ApplyReviewProposalInput>;
        params?: ApplyReviewProposalParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof applyReviewProposal>>, TError, {
    key: string;
    data: BodyType<ApplyReviewProposalInput>;
    params?: ApplyReviewProposalParams;
}, TContext>;
export type ApplyReviewProposalMutationResult = NonNullable<Awaited<ReturnType<typeof applyReviewProposal>>>;
export type ApplyReviewProposalMutationBody = BodyType<ApplyReviewProposalInput>;
export type ApplyReviewProposalMutationError = ErrorType<void | CorrectionRefusal>;
/**
 * @summary (Q2) Apply one proposed fix in one transaction — or, with dryRun=1, show what it would change (owner only)
 */
export declare const useApplyReviewProposal: <TError = ErrorType<void | CorrectionRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof applyReviewProposal>>, TError, {
        key: string;
        data: BodyType<ApplyReviewProposalInput>;
        params?: ApplyReviewProposalParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof applyReviewProposal>>, TError, {
    key: string;
    data: BodyType<ApplyReviewProposalInput>;
    params?: ApplyReviewProposalParams;
}, TContext>;
/**
 * Puts back every row's category, lock, provisional flag, transfer flag, its person's override and allowance flags; deletes the answers the fix created and restores the ones it replaced (same ids); reopens the review-queue items it answered; marks its decisions undone; restores the merchant memory (or, when more was learned since, switches off the rule it taught). Refuses, writing nothing, when a row it filed or an answer it wrote changed since (changed_since, naming them).
 * @summary (Q2) Undo one applied fix, whole and exactly (owner only)
 */
export declare const getUndoAppliedReviewProposalUrl: (id: string) => string;
export declare const undoAppliedReviewProposal: (id: string, options?: RequestInit) => Promise<CorrectionUndo>;
export declare const getUndoAppliedReviewProposalMutationOptions: <TError = ErrorType<void | CorrectionRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoAppliedReviewProposal>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof undoAppliedReviewProposal>>, TError, {
    id: string;
}, TContext>;
export type UndoAppliedReviewProposalMutationResult = NonNullable<Awaited<ReturnType<typeof undoAppliedReviewProposal>>>;
export type UndoAppliedReviewProposalMutationError = ErrorType<void | CorrectionRefusal>;
/**
 * @summary (Q2) Undo one applied fix, whole and exactly (owner only)
 */
export declare const useUndoAppliedReviewProposal: <TError = ErrorType<void | CorrectionRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoAppliedReviewProposal>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof undoAppliedReviewProposal>>, TError, {
    id: string;
}, TContext>;
/**
 * (Watch W1) The last 24 looks (newest first), the open findings, and the 20 most recently closed. Read-only: nothing is computed on this request. Each finding carries a one-line `summary` and a `facts` object of numbers. `texts.mode` is "off" until texting is set up.
 * @summary The hourly Watch, last looks and what it found
 */
export declare const getGetWatchUrl: () => string;
export declare const getWatch: (options?: RequestInit) => Promise<WatchResponse>;
export declare const getGetWatchQueryKey: () => readonly ["/api/watch"];
export declare const getGetWatchQueryOptions: <TData = Awaited<ReturnType<typeof getWatch>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatch>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatch>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchQueryResult = NonNullable<Awaited<ReturnType<typeof getWatch>>>;
export type GetWatchQueryError = ErrorType<unknown>;
/**
 * @summary The hourly Watch, last looks and what it found
 */
export declare function useGetWatch<TData = Awaited<ReturnType<typeof getWatch>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatch>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * One row per day from the daily metrics snapshot for `from`..`to` inclusive (default the last 30 days ending today; at most 93 days), oldest first. A field is null where that day's metrics version did not carry it. Per-debt balances are not part of it yet.
 * @summary The Watch's day-by-day record
 */
export declare const getGetWatchRecordUrl: (params?: GetWatchRecordParams) => string;
export declare const getWatchRecord: (params?: GetWatchRecordParams, options?: RequestInit) => Promise<WatchRecordResponse>;
export declare const getGetWatchRecordQueryKey: (params?: GetWatchRecordParams) => readonly ["/api/watch/record", ...GetWatchRecordParams[]];
export declare const getGetWatchRecordQueryOptions: <TData = Awaited<ReturnType<typeof getWatchRecord>>, TError = ErrorType<void>>(params?: GetWatchRecordParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchRecord>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchRecord>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchRecordQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchRecord>>>;
export type GetWatchRecordQueryError = ErrorType<void>;
/**
 * @summary The Watch's day-by-day record
 */
export declare function useGetWatchRecord<TData = Awaited<ReturnType<typeof getWatchRecord>>, TError = ErrorType<void>>(params?: GetWatchRecordParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchRecord>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Click-in 2b) The parts of a stored weekly figure: the spending facts' own category shares for the week's window (the same pass that made the figure, so the same rule), added up for the given categories. `total` is the stored figure that was clicked (`figure`); `liveTotal` is what the rows add up to now. When they differ, one "Changed since the look" row carries the difference so the rows still add up to `total`, and `note` says so in one short line. Read-only.
 * @summary The rows behind a week figure the Watch stores (a weekly line, the week's total, a Last week line)
 */
export declare const getGetWatchWeekRowsUrl: (params: GetWatchWeekRowsParams) => string;
export declare const getWatchWeekRows: (params: GetWatchWeekRowsParams, options?: RequestInit) => Promise<WatchWeekRows>;
export declare const getGetWatchWeekRowsQueryKey: (params?: GetWatchWeekRowsParams) => readonly ["/api/watch/week-rows", ...GetWatchWeekRowsParams[]];
export declare const getGetWatchWeekRowsQueryOptions: <TData = Awaited<ReturnType<typeof getWatchWeekRows>>, TError = ErrorType<void>>(params: GetWatchWeekRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchWeekRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchWeekRows>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchWeekRowsQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchWeekRows>>>;
export type GetWatchWeekRowsQueryError = ErrorType<void>;
/**
 * @summary The rows behind a week figure the Watch stores (a weekly line, the week's total, a Last week line)
 */
export declare function useGetWatchWeekRows<TData = Awaited<ReturnType<typeof getWatchWeekRows>>, TError = ErrorType<void>>(params: GetWatchWeekRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchWeekRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Get it back) Computed by code from the household's card-plan rules, its stored posted rows and the uses marked by hand. Money is in dollars with two decimals. No transaction rows; see /cards/get-it-back/rows.
 * @summary What the cards cost and give back (fees, credits, rewards, perks)
 */
export declare const getGetGetItBackUrl: (params?: GetGetItBackParams) => string;
export declare const getGetItBack: (params?: GetGetItBackParams, options?: RequestInit) => Promise<GetItBack>;
export declare const getGetGetItBackQueryKey: (params?: GetGetItBackParams) => readonly ["/api/cards/get-it-back", ...GetGetItBackParams[]];
export declare const getGetGetItBackQueryOptions: <TData = Awaited<ReturnType<typeof getGetItBack>>, TError = ErrorType<void>>(params?: GetGetItBackParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getGetItBack>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getGetItBack>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetGetItBackQueryResult = NonNullable<Awaited<ReturnType<typeof getGetItBack>>>;
export type GetGetItBackQueryError = ErrorType<void>;
/**
 * @summary What the cards cost and give back (fees, credits, rewards, perks)
 */
export declare function useGetGetItBack<TData = Awaited<ReturnType<typeof getGetItBack>>, TError = ErrorType<void>>(params?: GetGetItBackParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getGetItBack>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Keys: `summary:fees`, `summary:credits`, `summary:cashBack`, `summary:leftOnTable`, `card:<key>:fees`, `card:<key>:credits`, `card:<key>:cashBack`, `card:<key>:estimated`, `card:<key>:spend`, `credit:<ref>:<periodStart>`, `earn:<ref>`, `renewal:<key>`. A yearly fee not seen as a row is a `scheduled` line; a card with the issuer's own figure shows one `stated` line in `cashBack` (`estimated` and `earn` keep the rows). The rows' `amount` adds up to `total`, the figure clicked. At most 100 rows, newest first; when `truncated`, `total` still is the whole figure.
 * @summary The rows behind a Get it back figure
 */
export declare const getGetGetItBackRowsUrl: (params: GetGetItBackRowsParams) => string;
export declare const getGetItBackRows: (params: GetGetItBackRowsParams, options?: RequestInit) => Promise<GetItBackRows>;
export declare const getGetGetItBackRowsQueryKey: (params?: GetGetItBackRowsParams) => readonly ["/api/cards/get-it-back/rows", ...GetGetItBackRowsParams[]];
export declare const getGetGetItBackRowsQueryOptions: <TData = Awaited<ReturnType<typeof getGetItBackRows>>, TError = ErrorType<void>>(params: GetGetItBackRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getGetItBackRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getGetItBackRows>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetGetItBackRowsQueryResult = NonNullable<Awaited<ReturnType<typeof getGetItBackRows>>>;
export type GetGetItBackRowsQueryError = ErrorType<void>;
/**
 * @summary The rows behind a Get it back figure
 */
export declare function useGetGetItBackRows<TData = Awaited<ReturnType<typeof getGetItBackRows>>, TError = ErrorType<void>>(params: GetGetItBackRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getGetItBackRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Mark one use of a credit or perk
 */
export declare const getCreateGetItBackMarkUrl: () => string;
export declare const createGetItBackMark: (getItBackMarkInput: GetItBackMarkInput, options?: RequestInit) => Promise<GetItBackMark>;
export declare const getCreateGetItBackMarkMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createGetItBackMark>>, TError, {
        data: BodyType<GetItBackMarkInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createGetItBackMark>>, TError, {
    data: BodyType<GetItBackMarkInput>;
}, TContext>;
export type CreateGetItBackMarkMutationResult = NonNullable<Awaited<ReturnType<typeof createGetItBackMark>>>;
export type CreateGetItBackMarkMutationBody = BodyType<GetItBackMarkInput>;
export type CreateGetItBackMarkMutationError = ErrorType<void>;
/**
 * @summary Mark one use of a credit or perk
 */
export declare const useCreateGetItBackMark: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createGetItBackMark>>, TError, {
        data: BodyType<GetItBackMarkInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createGetItBackMark>>, TError, {
    data: BodyType<GetItBackMarkInput>;
}, TContext>;
/**
 * @summary Take a mark back
 */
export declare const getDeleteGetItBackMarkUrl: (id: string) => string;
export declare const deleteGetItBackMark: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteGetItBackMarkMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteGetItBackMark>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteGetItBackMark>>, TError, {
    id: string;
}, TContext>;
export type DeleteGetItBackMarkMutationResult = NonNullable<Awaited<ReturnType<typeof deleteGetItBackMark>>>;
export type DeleteGetItBackMarkMutationError = ErrorType<void>;
/**
 * @summary Take a mark back
 */
export declare const useDeleteGetItBackMark: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteGetItBackMark>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteGetItBackMark>>, TError, {
    id: string;
}, TContext>;
/**
 * (Watch: card plan) The household's own card-plan rules (rows the household loaded) judged against its stored rows, computed now by code with fixed wording. Every line names the rows behind it (`txnIds`). Reads stored rows only.
 * @summary The day's card-plan report (followed, broken, coming up, cannot see)
 */
export declare const getGetWatchCardPlanUrl: () => string;
export declare const getWatchCardPlan: (options?: RequestInit) => Promise<CardPlanReportResponse>;
export declare const getGetWatchCardPlanQueryKey: () => readonly ["/api/watch/card-plan"];
export declare const getGetWatchCardPlanQueryOptions: <TData = Awaited<ReturnType<typeof getWatchCardPlan>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchCardPlan>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchCardPlan>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchCardPlanQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchCardPlan>>>;
export type GetWatchCardPlanQueryError = ErrorType<unknown>;
/**
 * @summary The day's card-plan report (followed, broken, coming up, cannot see)
 */
export declare function useGetWatchCardPlan<TData = Awaited<ReturnType<typeof getWatchCardPlan>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchCardPlan>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary The rows behind a card-plan line
 */
export declare const getGetWatchCardPlanRowsUrl: (params: GetWatchCardPlanRowsParams) => string;
export declare const getWatchCardPlanRows: (params: GetWatchCardPlanRowsParams, options?: RequestInit) => Promise<WatchWeekRows>;
export declare const getGetWatchCardPlanRowsQueryKey: (params?: GetWatchCardPlanRowsParams) => readonly ["/api/watch/card-plan/rows", ...GetWatchCardPlanRowsParams[]];
export declare const getGetWatchCardPlanRowsQueryOptions: <TData = Awaited<ReturnType<typeof getWatchCardPlanRows>>, TError = ErrorType<void>>(params: GetWatchCardPlanRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchCardPlanRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchCardPlanRows>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchCardPlanRowsQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchCardPlanRows>>>;
export type GetWatchCardPlanRowsQueryError = ErrorType<void>;
/**
 * @summary The rows behind a card-plan line
 */
export declare function useGetWatchCardPlanRows<TData = Awaited<ReturnType<typeof getWatchCardPlanRows>>, TError = ErrorType<void>>(params: GetWatchCardPlanRowsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchCardPlanRows>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary The household's card-plan rules
 */
export declare const getGetWatchCardPlanRulesUrl: () => string;
export declare const getWatchCardPlanRules: (options?: RequestInit) => Promise<CardPlanRules>;
export declare const getGetWatchCardPlanRulesQueryKey: () => readonly ["/api/watch/card-plan/rules"];
export declare const getGetWatchCardPlanRulesQueryOptions: <TData = Awaited<ReturnType<typeof getWatchCardPlanRules>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchCardPlanRules>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchCardPlanRules>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchCardPlanRulesQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchCardPlanRules>>>;
export type GetWatchCardPlanRulesQueryError = ErrorType<unknown>;
/**
 * @summary The household's card-plan rules
 */
export declare function useGetWatchCardPlanRules<TData = Awaited<ReturnType<typeof getWatchCardPlanRules>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchCardPlanRules>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Replace the household's whole card-plan rule set
 */
export declare const getReplaceWatchCardPlanRulesUrl: () => string;
export declare const replaceWatchCardPlanRules: (cardPlanRules: CardPlanRules, options?: RequestInit) => Promise<CardPlanRulesWritten>;
export declare const getReplaceWatchCardPlanRulesMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof replaceWatchCardPlanRules>>, TError, {
        data: BodyType<CardPlanRules>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof replaceWatchCardPlanRules>>, TError, {
    data: BodyType<CardPlanRules>;
}, TContext>;
export type ReplaceWatchCardPlanRulesMutationResult = NonNullable<Awaited<ReturnType<typeof replaceWatchCardPlanRules>>>;
export type ReplaceWatchCardPlanRulesMutationBody = BodyType<CardPlanRules>;
export type ReplaceWatchCardPlanRulesMutationError = ErrorType<void>;
/**
 * @summary Replace the household's whole card-plan rule set
 */
export declare const useReplaceWatchCardPlanRules: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof replaceWatchCardPlanRules>>, TError, {
        data: BodyType<CardPlanRules>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof replaceWatchCardPlanRules>>, TError, {
    data: BodyType<CardPlanRules>;
}, TContext>;
/**
 * Any omitted optional field keeps its stored value; an explicit null (or [] for a list) clears it.
 * @summary Add or update card-plan accounts and rules by key / ref (nothing else is touched)
 */
export declare const getUpsertWatchCardPlanRulesUrl: () => string;
export declare const upsertWatchCardPlanRules: (cardPlanRules: CardPlanRules, options?: RequestInit) => Promise<CardPlanRulesWritten>;
export declare const getUpsertWatchCardPlanRulesMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof upsertWatchCardPlanRules>>, TError, {
        data: BodyType<CardPlanRules>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof upsertWatchCardPlanRules>>, TError, {
    data: BodyType<CardPlanRules>;
}, TContext>;
export type UpsertWatchCardPlanRulesMutationResult = NonNullable<Awaited<ReturnType<typeof upsertWatchCardPlanRules>>>;
export type UpsertWatchCardPlanRulesMutationBody = BodyType<CardPlanRules>;
export type UpsertWatchCardPlanRulesMutationError = ErrorType<void>;
/**
 * @summary Add or update card-plan accounts and rules by key / ref (nothing else is touched)
 */
export declare const useUpsertWatchCardPlanRules: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof upsertWatchCardPlanRules>>, TError, {
        data: BodyType<CardPlanRules>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof upsertWatchCardPlanRules>>, TError, {
    data: BodyType<CardPlanRules>;
}, TContext>;
/**
 * @summary Look at the budget now (owner only)
 */
export declare const getRunWatchUrl: () => string;
export declare const runWatch: (options?: RequestInit) => Promise<WatchRunResult>;
export declare const getRunWatchMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runWatch>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof runWatch>>, TError, void, TContext>;
export type RunWatchMutationResult = NonNullable<Awaited<ReturnType<typeof runWatch>>>;
export type RunWatchMutationError = ErrorType<void>;
/**
 * @summary Look at the budget now (owner only)
 */
export declare const useRunWatch: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runWatch>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof runWatch>>, TError, void, TContext>;
/**
 * "expected" closes it as resolved and records that it was expected; "dismiss" closes it as dismissed. The two are kept apart.
 * @summary Close a finding as expected or dismissed
 */
export declare const getAnswerWatchFindingUrl: (id: string) => string;
export declare const answerWatchFinding: (id: string, watchAnswerBody: WatchAnswerBody, options?: RequestInit) => Promise<WatchFinding>;
export declare const getAnswerWatchFindingMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof answerWatchFinding>>, TError, {
        id: string;
        data: BodyType<WatchAnswerBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof answerWatchFinding>>, TError, {
    id: string;
    data: BodyType<WatchAnswerBody>;
}, TContext>;
export type AnswerWatchFindingMutationResult = NonNullable<Awaited<ReturnType<typeof answerWatchFinding>>>;
export type AnswerWatchFindingMutationBody = BodyType<WatchAnswerBody>;
export type AnswerWatchFindingMutationError = ErrorType<void>;
/**
 * @summary Close a finding as expected or dismissed
 */
export declare const useAnswerWatchFinding: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof answerWatchFinding>>, TError, {
        id: string;
        data: BodyType<WatchAnswerBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof answerWatchFinding>>, TError, {
    id: string;
    data: BodyType<WatchAnswerBody>;
}, TContext>;
/**
 * (Watch W3) How many stores, categories and weeks the Watch has a normal for and when it was last computed, the active "expected" rules (one plain line each), and the finding kinds lowered one step because they were dismissed 3 times in 30 days.
 * @summary What the Watch has learned about this household
 */
export declare const getGetWatchLearnedUrl: () => string;
export declare const getWatchLearned: (options?: RequestInit) => Promise<WatchLearned>;
export declare const getGetWatchLearnedQueryKey: () => readonly ["/api/watch/learned"];
export declare const getGetWatchLearnedQueryOptions: <TData = Awaited<ReturnType<typeof getWatchLearned>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchLearned>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchLearned>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchLearnedQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchLearned>>>;
export type GetWatchLearnedQueryError = ErrorType<unknown>;
/**
 * @summary What the Watch has learned about this household
 */
export declare function useGetWatchLearned<TData = Awaited<ReturnType<typeof getWatchLearned>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchLearned>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Forget an "expected" rule
 */
export declare const getForgetWatchExpectedUrl: (id: string) => string;
export declare const forgetWatchExpected: (id: string, options?: RequestInit) => Promise<WatchForgetResult>;
export declare const getForgetWatchExpectedMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof forgetWatchExpected>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof forgetWatchExpected>>, TError, {
    id: string;
}, TContext>;
export type ForgetWatchExpectedMutationResult = NonNullable<Awaited<ReturnType<typeof forgetWatchExpected>>>;
export type ForgetWatchExpectedMutationError = ErrorType<void>;
/**
 * @summary Forget an "expected" rule
 */
export declare const useForgetWatchExpected: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof forgetWatchExpected>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof forgetWatchExpected>>, TError, {
    id: string;
}, TContext>;
/**
 * (Watch W3) The top 5 cuts, each scored by the app's own payoff simulation with that amount added to the plan every month. Days sooner is first-of-month to first-of-month (the simulation reports the debt-free month).
 * @summary Which one cut gets the household out of debt soonest
 */
export declare const getGetWatchFixesUrl: () => string;
export declare const getWatchFixes: (options?: RequestInit) => Promise<WatchFixes>;
export declare const getGetWatchFixesQueryKey: () => readonly ["/api/watch/fixes"];
export declare const getGetWatchFixesQueryOptions: <TData = Awaited<ReturnType<typeof getWatchFixes>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchFixes>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchFixes>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchFixesQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchFixes>>>;
export type GetWatchFixesQueryError = ErrorType<unknown>;
/**
 * @summary Which one cut gets the household out of debt soonest
 */
export declare function useGetWatchFixes<TData = Awaited<ReturnType<typeof getWatchFixes>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchFixes>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Watch W7) The most recent stored week review: each weekly line's spent against its amount, the week total, the debt change, the wins the data shows and the one plan line for next week. `review` is null until the first Sunday review has been written. Read-only: nothing is computed here.
 * @summary The last Sunday week review
 */
export declare const getGetWatchReviewUrl: () => string;
export declare const getWatchReview: (options?: RequestInit) => Promise<WatchWeekReviewResponse>;
export declare const getGetWatchReviewQueryKey: () => readonly ["/api/watch/review"];
export declare const getGetWatchReviewQueryOptions: <TData = Awaited<ReturnType<typeof getWatchReview>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchReview>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchReview>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchReviewQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchReview>>>;
export type GetWatchReviewQueryError = ErrorType<unknown>;
/**
 * @summary The last Sunday week review
 */
export declare function useGetWatchReview<TData = Awaited<ReturnType<typeof getWatchReview>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchReview>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (Watch W6) The current facts grouped by topic: decisions and pinned facts first, then what members told H2, then what H2 learned overnight. A learned fact marked wrong stays out until its figures change materially. A learned fact that replaced an older one carries `previous` (the old sentence and the day it stopped being true). Read-only: nothing is computed here.
 * @summary What H2 knows about this household
 */
export declare const getGetWatchBrainUrl: () => string;
export declare const getWatchBrain: (options?: RequestInit) => Promise<BrainResponse>;
export declare const getGetWatchBrainQueryKey: () => readonly ["/api/watch/brain"];
export declare const getGetWatchBrainQueryOptions: <TData = Awaited<ReturnType<typeof getWatchBrain>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchBrain>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchBrain>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchBrainQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchBrain>>>;
export type GetWatchBrainQueryError = ErrorType<unknown>;
/**
 * @summary What H2 knows about this household
 */
export declare function useGetWatchBrain<TData = Awaited<ReturnType<typeof getWatchBrain>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchBrain>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Stores the words exactly as typed (at most 240 characters; 200 facts a household; 20 writes a minute a user). `about` links the fact to a store (its name), a budget category, a bill (recurring item), a debt or a member by id; `neverFlag` with a store or a category means the Watch does not raise findings for it again (never a late bill, cash under the cushion, a shortfall, a debt behind its pace, or the weekly total).
 * @summary Tell H2 something, or record a decision
 */
export declare const getTeachBrainFactUrl: () => string;
export declare const teachBrainFact: (brainTeachBody: BrainTeachBody, options?: RequestInit) => Promise<BrainFact>;
export declare const getTeachBrainFactMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof teachBrainFact>>, TError, {
        data: BodyType<BrainTeachBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof teachBrainFact>>, TError, {
    data: BodyType<BrainTeachBody>;
}, TContext>;
export type TeachBrainFactMutationResult = NonNullable<Awaited<ReturnType<typeof teachBrainFact>>>;
export type TeachBrainFactMutationBody = BodyType<BrainTeachBody>;
export type TeachBrainFactMutationError = ErrorType<void>;
/**
 * @summary Tell H2 something, or record a decision
 */
export declare const useTeachBrainFact: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof teachBrainFact>>, TError, {
        data: BodyType<BrainTeachBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof teachBrainFact>>, TError, {
    data: BodyType<BrainTeachBody>;
}, TContext>;
/**
 * @summary Edit a taught fact or decision, or pin or unpin any fact
 */
export declare const getPatchBrainFactUrl: (id: string) => string;
export declare const patchBrainFact: (id: string, brainPatchBody: BrainPatchBody, options?: RequestInit) => Promise<BrainFact>;
export declare const getPatchBrainFactMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof patchBrainFact>>, TError, {
        id: string;
        data: BodyType<BrainPatchBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof patchBrainFact>>, TError, {
    id: string;
    data: BodyType<BrainPatchBody>;
}, TContext>;
export type PatchBrainFactMutationResult = NonNullable<Awaited<ReturnType<typeof patchBrainFact>>>;
export type PatchBrainFactMutationBody = BodyType<BrainPatchBody>;
export type PatchBrainFactMutationError = ErrorType<void>;
/**
 * @summary Edit a taught fact or decision, or pin or unpin any fact
 */
export declare const usePatchBrainFact: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof patchBrainFact>>, TError, {
        id: string;
        data: BodyType<BrainPatchBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof patchBrainFact>>, TError, {
    id: string;
    data: BodyType<BrainPatchBody>;
}, TContext>;
/**
 * @summary Delete a taught fact or decision
 */
export declare const getDeleteBrainFactUrl: (id: string) => string;
export declare const deleteBrainFact: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteBrainFactMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteBrainFact>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteBrainFact>>, TError, {
    id: string;
}, TContext>;
export type DeleteBrainFactMutationResult = NonNullable<Awaited<ReturnType<typeof deleteBrainFact>>>;
export type DeleteBrainFactMutationError = ErrorType<void>;
/**
 * @summary Delete a taught fact or decision
 */
export declare const useDeleteBrainFact: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteBrainFact>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteBrainFact>>, TError, {
    id: string;
}, TContext>;
/**
 * Hides it. It stays hidden until its figures change materially (then H2 writes a new fact).
 * @summary Say a learned fact is wrong
 */
export declare const getMarkBrainFactWrongUrl: (id: string) => string;
export declare const markBrainFactWrong: (id: string, options?: RequestInit) => Promise<void>;
export declare const getMarkBrainFactWrongMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof markBrainFactWrong>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof markBrainFactWrong>>, TError, {
    id: string;
}, TContext>;
export type MarkBrainFactWrongMutationResult = NonNullable<Awaited<ReturnType<typeof markBrainFactWrong>>>;
export type MarkBrainFactWrongMutationError = ErrorType<void>;
/**
 * @summary Say a learned fact is wrong
 */
export declare const useMarkBrainFactWrong: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof markBrainFactWrong>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof markBrainFactWrong>>, TError, {
    id: string;
}, TContext>;
/**
 * Runs the nightly learner for this household now. It reads what is already stored; it never calls the bank.
 * @summary Learn now (owner only)
 */
export declare const getLearnBrainNowUrl: () => string;
export declare const learnBrainNow: (options?: RequestInit) => Promise<BrainLearnResult>;
export declare const getLearnBrainNowMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof learnBrainNow>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof learnBrainNow>>, TError, void, TContext>;
export type LearnBrainNowMutationResult = NonNullable<Awaited<ReturnType<typeof learnBrainNow>>>;
export type LearnBrainNowMutationError = ErrorType<void>;
/**
 * @summary Learn now (owner only)
 */
export declare const useLearnBrainNow: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof learnBrainNow>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof learnBrainNow>>, TError, void, TContext>;
/**
 * (AI-3) Findings are written by deterministic detectors over the money position, the bills, the budget and the recent rows — no model call. The payload carries ids (refs) and numbers (figures), never a merchant name. `open` = not resolved and not dismissed.
 * @summary What the proactive monitor noticed (open by default), newest first
 */
export declare const getListAgentFindingsUrl: (params?: ListAgentFindingsParams) => string;
export declare const listAgentFindings: (params?: ListAgentFindingsParams, options?: RequestInit) => Promise<AgentFindingList>;
export declare const getListAgentFindingsQueryKey: (params?: ListAgentFindingsParams) => readonly ["/api/agent/findings", ...ListAgentFindingsParams[]];
export declare const getListAgentFindingsQueryOptions: <TData = Awaited<ReturnType<typeof listAgentFindings>>, TError = ErrorType<unknown>>(params?: ListAgentFindingsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAgentFindings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listAgentFindings>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListAgentFindingsQueryResult = NonNullable<Awaited<ReturnType<typeof listAgentFindings>>>;
export type ListAgentFindingsQueryError = ErrorType<unknown>;
/**
 * @summary What the proactive monitor noticed (open by default), newest first
 */
export declare function useListAgentFindings<TData = Awaited<ReturnType<typeof listAgentFindings>>, TError = ErrorType<unknown>>(params?: ListAgentFindingsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAgentFindings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Dismiss a finding (it stays in the ledger, out of the open list)
 */
export declare const getDismissAgentFindingUrl: (id: string) => string;
export declare const dismissAgentFinding: (id: string, options?: RequestInit) => Promise<AgentFinding>;
export declare const getDismissAgentFindingMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof dismissAgentFinding>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof dismissAgentFinding>>, TError, {
    id: string;
}, TContext>;
export type DismissAgentFindingMutationResult = NonNullable<Awaited<ReturnType<typeof dismissAgentFinding>>>;
export type DismissAgentFindingMutationError = ErrorType<void>;
/**
 * @summary Dismiss a finding (it stays in the ledger, out of the open list)
 */
export declare const useDismissAgentFinding: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof dismissAgentFinding>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof dismissAgentFinding>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Mark a finding resolved (it will not re-fire for 7 days unless it gets more severe)
 */
export declare const getResolveAgentFindingUrl: (id: string) => string;
export declare const resolveAgentFinding: (id: string, options?: RequestInit) => Promise<AgentFinding>;
export declare const getResolveAgentFindingMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof resolveAgentFinding>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof resolveAgentFinding>>, TError, {
    id: string;
}, TContext>;
export type ResolveAgentFindingMutationResult = NonNullable<Awaited<ReturnType<typeof resolveAgentFinding>>>;
export type ResolveAgentFindingMutationError = ErrorType<void>;
/**
 * @summary Mark a finding resolved (it will not re-fire for 7 days unless it gets more severe)
 */
export declare const useResolveAgentFinding: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof resolveAgentFinding>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof resolveAgentFinding>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Run the monitor for this household now (owner only)
 */
export declare const getRunAgentMonitorUrl: () => string;
export declare const runAgentMonitor: (options?: RequestInit) => Promise<AgentMonitorRunResult>;
export declare const getRunAgentMonitorMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runAgentMonitor>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof runAgentMonitor>>, TError, void, TContext>;
export type RunAgentMonitorMutationResult = NonNullable<Awaited<ReturnType<typeof runAgentMonitor>>>;
export type RunAgentMonitorMutationError = ErrorType<void>;
/**
 * @summary Run the monitor for this household now (owner only)
 */
export declare const useRunAgentMonitor: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runAgentMonitor>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof runAgentMonitor>>, TError, void, TContext>;
/**
 * @summary The agent's recent runs, newest first
 */
export declare const getListAgentRunsUrl: (params?: ListAgentRunsParams) => string;
export declare const listAgentRuns: (params?: ListAgentRunsParams, options?: RequestInit) => Promise<AgentRunList>;
export declare const getListAgentRunsQueryKey: (params?: ListAgentRunsParams) => readonly ["/api/agent/runs", ...ListAgentRunsParams[]];
export declare const getListAgentRunsQueryOptions: <TData = Awaited<ReturnType<typeof listAgentRuns>>, TError = ErrorType<unknown>>(params?: ListAgentRunsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAgentRuns>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listAgentRuns>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListAgentRunsQueryResult = NonNullable<Awaited<ReturnType<typeof listAgentRuns>>>;
export type ListAgentRunsQueryError = ErrorType<unknown>;
/**
 * @summary The agent's recent runs, newest first
 */
export declare function useListAgentRuns<TData = Awaited<ReturnType<typeof listAgentRuns>>, TError = ErrorType<unknown>>(params?: ListAgentRunsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAgentRuns>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary The Activity trail — what the agent did, newest first
 */
export declare const getListAgentActionsUrl: (params?: ListAgentActionsParams) => string;
export declare const listAgentActions: (params?: ListAgentActionsParams, options?: RequestInit) => Promise<AgentActionList>;
export declare const getListAgentActionsQueryKey: (params?: ListAgentActionsParams) => readonly ["/api/agent/actions", ...ListAgentActionsParams[]];
export declare const getListAgentActionsQueryOptions: <TData = Awaited<ReturnType<typeof listAgentActions>>, TError = ErrorType<unknown>>(params?: ListAgentActionsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAgentActions>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listAgentActions>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListAgentActionsQueryResult = NonNullable<Awaited<ReturnType<typeof listAgentActions>>>;
export type ListAgentActionsQueryError = ErrorType<unknown>;
/**
 * @summary The Activity trail — what the agent did, newest first
 */
export declare function useListAgentActions<TData = Awaited<ReturnType<typeof listAgentActions>>, TError = ErrorType<unknown>>(params?: ListAgentActionsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAgentActions>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Only reversible action types can be undone. `set_category` (the categorizer's model pass) undoes the decision it recorded and stamps the action.
 * @summary Undo a reversible agent action
 */
export declare const getUndoAgentActionUrl: (id: string) => string;
export declare const undoAgentAction: (id: string, options?: RequestInit) => Promise<AgentAction>;
export declare const getUndoAgentActionMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoAgentAction>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof undoAgentAction>>, TError, {
    id: string;
}, TContext>;
export type UndoAgentActionMutationResult = NonNullable<Awaited<ReturnType<typeof undoAgentAction>>>;
export type UndoAgentActionMutationError = ErrorType<void>;
/**
 * @summary Undo a reversible agent action
 */
export declare const useUndoAgentAction: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoAgentAction>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof undoAgentAction>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Owner only. Run the deterministic categorization stages over the
household's rows dated on/after `since` (default: the last 90 days).
(V7) With `scope: all`, over every row from the household's oldest
(`since` is ignored), in slices of 500 ids, oldest first. Locked rows
and rows a person filed are never touched. When AI is on, the model
pass over the rows still undecided plus the open review queue is
enqueued as background jobs. Idempotent: a second run with nothing
changed records nothing.

 */
export declare const getRunCategorizationUrl: () => string;
export declare const runCategorization: (runCategorizationInput?: RunCategorizationInput, options?: RequestInit) => Promise<CategorizationRunResult>;
export declare const getRunCategorizationMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runCategorization>>, TError, {
        data: BodyType<RunCategorizationInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof runCategorization>>, TError, {
    data: BodyType<RunCategorizationInput>;
}, TContext>;
export type RunCategorizationMutationResult = NonNullable<Awaited<ReturnType<typeof runCategorization>>>;
export type RunCategorizationMutationBody = BodyType<RunCategorizationInput>;
export type RunCategorizationMutationError = ErrorType<void>;
/**
 * @summary Owner only. Run the deterministic categorization stages over the
household's rows dated on/after `since` (default: the last 90 days).
(V7) With `scope: all`, over every row from the household's oldest
(`since` is ignored), in slices of 500 ids, oldest first. Locked rows
and rows a person filed are never touched. When AI is on, the model
pass over the rows still undecided plus the open review queue is
enqueued as background jobs. Idempotent: a second run with nothing
changed records nothing.

 */
export declare const useRunCategorization: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runCategorization>>, TError, {
        data: BodyType<RunCategorizationInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof runCategorization>>, TError, {
    data: BodyType<RunCategorizationInput>;
}, TContext>;
/**
 * @summary (V1) What files the household's charges and how far the model may go:
the owner's two switches, AI status, the deterministic engine's
counts, the model's mode and the requirements it still has to meet,
the last 20 decisions (any source) and the review-queue count;
(V7) the backlog (unfiled charges, the oldest one's date, provisional
rows) and one row per linked bank (data through, automatic updates).
Any member. The model's mode is computed by the same function the
categorize job uses.

 */
export declare const getGetCategorizationSettingsUrl: () => string;
export declare const getCategorizationSettings: (options?: RequestInit) => Promise<CategorizationSettings>;
export declare const getGetCategorizationSettingsQueryKey: () => readonly ["/api/categorization/settings"];
export declare const getGetCategorizationSettingsQueryOptions: <TData = Awaited<ReturnType<typeof getCategorizationSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getCategorizationSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getCategorizationSettings>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetCategorizationSettingsQueryResult = NonNullable<Awaited<ReturnType<typeof getCategorizationSettings>>>;
export type GetCategorizationSettingsQueryError = ErrorType<unknown>;
/**
 * @summary (V1) What files the household's charges and how far the model may go:
the owner's two switches, AI status, the deterministic engine's
counts, the model's mode and the requirements it still has to meet,
the last 20 decisions (any source) and the review-queue count;
(V7) the backlog (unfiled charges, the oldest one's date, provisional
rows) and one row per linked bank (data through, automatic updates).
Any member. The model's mode is computed by the same function the
categorize job uses.

 */
export declare function useGetCategorizationSettings<TData = Awaited<ReturnType<typeof getCategorizationSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getCategorizationSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary (V1) Owner only. Set `autoCategorize` and/or `modelAutoCategorize` in
the owner's settings preferences (created when missing; every other
preference key kept). Returns the same view as GET.

 */
export declare const getUpdateCategorizationSettingsUrl: () => string;
export declare const updateCategorizationSettings: (categorizationSettingsInput: CategorizationSettingsInput, options?: RequestInit) => Promise<CategorizationSettings>;
export declare const getUpdateCategorizationSettingsMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateCategorizationSettings>>, TError, {
        data: BodyType<CategorizationSettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateCategorizationSettings>>, TError, {
    data: BodyType<CategorizationSettingsInput>;
}, TContext>;
export type UpdateCategorizationSettingsMutationResult = NonNullable<Awaited<ReturnType<typeof updateCategorizationSettings>>>;
export type UpdateCategorizationSettingsMutationBody = BodyType<CategorizationSettingsInput>;
export type UpdateCategorizationSettingsMutationError = ErrorType<void>;
/**
 * @summary (V1) Owner only. Set `autoCategorize` and/or `modelAutoCategorize` in
the owner's settings preferences (created when missing; every other
preference key kept). Returns the same view as GET.

 */
export declare const useUpdateCategorizationSettings: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateCategorizationSettings>>, TError, {
        data: BodyType<CategorizationSettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateCategorizationSettings>>, TError, {
    data: BodyType<CategorizationSettingsInput>;
}, TContext>;
/**
 * (F2) Refuses (409, code direction_conflict, nothing written) a suggestion that would file money IN under an expense category or money OUT under an income one (categoryDirectionConflict — a refund, a transfer, a debt row are never a conflict).
 */
export declare const getAcceptCategorizationDecisionUrl: (decisionId: string) => string;
export declare const acceptCategorizationDecision: (decisionId: string, options?: RequestInit) => Promise<ReviewResolution>;
export declare const getAcceptCategorizationDecisionMutationOptions: <TError = ErrorType<void | ReviewRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof acceptCategorizationDecision>>, TError, {
        decisionId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof acceptCategorizationDecision>>, TError, {
    decisionId: string;
}, TContext>;
export type AcceptCategorizationDecisionMutationResult = NonNullable<Awaited<ReturnType<typeof acceptCategorizationDecision>>>;
export type AcceptCategorizationDecisionMutationError = ErrorType<void | ReviewRefusal>;
export declare const useAcceptCategorizationDecision: <TError = ErrorType<void | ReviewRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof acceptCategorizationDecision>>, TError, {
        decisionId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof acceptCategorizationDecision>>, TError, {
    decisionId: string;
}, TContext>;
export declare const getSkipCategorizationDecisionUrl: (decisionId: string) => string;
export declare const skipCategorizationDecision: (decisionId: string, options?: RequestInit) => Promise<ReviewResolution>;
export declare const getSkipCategorizationDecisionMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof skipCategorizationDecision>>, TError, {
        decisionId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof skipCategorizationDecision>>, TError, {
    decisionId: string;
}, TContext>;
export type SkipCategorizationDecisionMutationResult = NonNullable<Awaited<ReturnType<typeof skipCategorizationDecision>>>;
export type SkipCategorizationDecisionMutationError = ErrorType<void>;
export declare const useSkipCategorizationDecision: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof skipCategorizationDecision>>, TError, {
        decisionId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof skipCategorizationDecision>>, TError, {
    decisionId: string;
}, TContext>;
/**
 * (F2) Refuses (409, code direction_conflict, nothing written) a category that would file money IN under an expense category or money OUT under an income one. (F2) Merchant memory is sign-aware: money in learns apart from money out.
 * @summary File the row by hand (locked), learn merchant memory, and return the
retroactive candidates. Never applies them.

 */
export declare const getCorrectCategorizationDecisionUrl: (decisionId: string) => string;
export declare const correctCategorizationDecision: (decisionId: string, correctDecisionInput: CorrectDecisionInput, options?: RequestInit) => Promise<ReviewResolution>;
export declare const getCorrectCategorizationDecisionMutationOptions: <TError = ErrorType<void | ReviewRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof correctCategorizationDecision>>, TError, {
        decisionId: string;
        data: BodyType<CorrectDecisionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof correctCategorizationDecision>>, TError, {
    decisionId: string;
    data: BodyType<CorrectDecisionInput>;
}, TContext>;
export type CorrectCategorizationDecisionMutationResult = NonNullable<Awaited<ReturnType<typeof correctCategorizationDecision>>>;
export type CorrectCategorizationDecisionMutationBody = BodyType<CorrectDecisionInput>;
export type CorrectCategorizationDecisionMutationError = ErrorType<void | ReviewRefusal>;
/**
 * @summary File the row by hand (locked), learn merchant memory, and return the
retroactive candidates. Never applies them.

 */
export declare const useCorrectCategorizationDecision: <TError = ErrorType<void | ReviewRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof correctCategorizationDecision>>, TError, {
        decisionId: string;
        data: BodyType<CorrectDecisionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof correctCategorizationDecision>>, TError, {
    decisionId: string;
    data: BodyType<CorrectDecisionInput>;
}, TContext>;
/**
 * @summary (PR-A2) How one charge was filed: its decisions, newest first, at most
20. A charge outside the household answers 404.

 */
export declare const getListCategoryDecisionsUrl: (params: ListCategoryDecisionsParams) => string;
export declare const listCategoryDecisions: (params: ListCategoryDecisionsParams, options?: RequestInit) => Promise<CategoryDecision[]>;
export declare const getListCategoryDecisionsQueryKey: (params?: ListCategoryDecisionsParams) => readonly ["/api/category-decisions", ...ListCategoryDecisionsParams[]];
export declare const getListCategoryDecisionsQueryOptions: <TData = Awaited<ReturnType<typeof listCategoryDecisions>>, TError = ErrorType<void>>(params: ListCategoryDecisionsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listCategoryDecisions>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listCategoryDecisions>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListCategoryDecisionsQueryResult = NonNullable<Awaited<ReturnType<typeof listCategoryDecisions>>>;
export type ListCategoryDecisionsQueryError = ErrorType<void>;
/**
 * @summary (PR-A2) How one charge was filed: its decisions, newest first, at most
20. A charge outside the household answers 404.

 */
export declare function useListCategoryDecisions<TData = Awaited<ReturnType<typeof listCategoryDecisions>>, TError = ErrorType<void>>(params: ListCategoryDecisionsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listCategoryDecisions>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Restore the decision's previous category, clear provisional, stamp
undone_at and disable the memory it created.

 */
export declare const getUndoCategoryDecisionUrl: (id: string) => string;
export declare const undoCategoryDecision: (id: string, options?: RequestInit) => Promise<UndoDecisionResult>;
export declare const getUndoCategoryDecisionMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoCategoryDecision>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof undoCategoryDecision>>, TError, {
    id: string;
}, TContext>;
export type UndoCategoryDecisionMutationResult = NonNullable<Awaited<ReturnType<typeof undoCategoryDecision>>>;
export type UndoCategoryDecisionMutationError = ErrorType<void>;
/**
 * @summary Restore the decision's previous category, clear provisional, stamp
undone_at and disable the memory it created.

 */
export declare const useUndoCategoryDecision: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoCategoryDecision>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof undoCategoryDecision>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Merchant memory, with its evidence counts.
 */
export declare const getListLearnedRulesUrl: () => string;
export declare const listLearnedRules: (options?: RequestInit) => Promise<LearnedRule[]>;
export declare const getListLearnedRulesQueryKey: () => readonly ["/api/learned-rules"];
export declare const getListLearnedRulesQueryOptions: <TData = Awaited<ReturnType<typeof listLearnedRules>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listLearnedRules>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listLearnedRules>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListLearnedRulesQueryResult = NonNullable<Awaited<ReturnType<typeof listLearnedRules>>>;
export type ListLearnedRulesQueryError = ErrorType<unknown>;
/**
 * @summary Merchant memory, with its evidence counts.
 */
export declare function useListLearnedRules<TData = Awaited<ReturnType<typeof listLearnedRules>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listLearnedRules>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getUpdateLearnedRuleUrl: (id: string) => string;
export declare const updateLearnedRule: (id: string, updateLearnedRuleInput: UpdateLearnedRuleInput, options?: RequestInit) => Promise<LearnedRule>;
export declare const getUpdateLearnedRuleMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateLearnedRule>>, TError, {
        id: string;
        data: BodyType<UpdateLearnedRuleInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateLearnedRule>>, TError, {
    id: string;
    data: BodyType<UpdateLearnedRuleInput>;
}, TContext>;
export type UpdateLearnedRuleMutationResult = NonNullable<Awaited<ReturnType<typeof updateLearnedRule>>>;
export type UpdateLearnedRuleMutationBody = BodyType<UpdateLearnedRuleInput>;
export type UpdateLearnedRuleMutationError = ErrorType<void>;
export declare const useUpdateLearnedRule: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateLearnedRule>>, TError, {
        id: string;
        data: BodyType<UpdateLearnedRuleInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateLearnedRule>>, TError, {
    id: string;
    data: BodyType<UpdateLearnedRuleInput>;
}, TContext>;
export declare const getDeleteLearnedRuleUrl: (id: string) => string;
export declare const deleteLearnedRule: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteLearnedRuleMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteLearnedRule>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteLearnedRule>>, TError, {
    id: string;
}, TContext>;
export type DeleteLearnedRuleMutationResult = NonNullable<Awaited<ReturnType<typeof deleteLearnedRule>>>;
export type DeleteLearnedRuleMutationError = ErrorType<void>;
export declare const useDeleteLearnedRule: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteLearnedRule>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteLearnedRule>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Explicit request: file every unlocked row of this merchant (within the
rule's scope) into its category. Each write is a `user` decision.
(PR-A2) With `dryRun=true` nothing is written: the answer is how many
rows would move and up to five of them. The server also reads
`{ "dryRun": true }` in the JSON body; the typed client sends the query
parameter, which keeps existing callers of the mutation unchanged.

 */
export declare const getApplyLearnedRuleRetroactivelyUrl: (id: string, params?: ApplyLearnedRuleRetroactivelyParams) => string;
export declare const applyLearnedRuleRetroactively: (id: string, params?: ApplyLearnedRuleRetroactivelyParams, options?: RequestInit) => Promise<ApplyRetroactivelyResult>;
export declare const getApplyLearnedRuleRetroactivelyMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof applyLearnedRuleRetroactively>>, TError, {
        id: string;
        params?: ApplyLearnedRuleRetroactivelyParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof applyLearnedRuleRetroactively>>, TError, {
    id: string;
    params?: ApplyLearnedRuleRetroactivelyParams;
}, TContext>;
export type ApplyLearnedRuleRetroactivelyMutationResult = NonNullable<Awaited<ReturnType<typeof applyLearnedRuleRetroactively>>>;
export type ApplyLearnedRuleRetroactivelyMutationError = ErrorType<void>;
/**
 * @summary Explicit request: file every unlocked row of this merchant (within the
rule's scope) into its category. Each write is a `user` decision.
(PR-A2) With `dryRun=true` nothing is written: the answer is how many
rows would move and up to five of them. The server also reads
`{ "dryRun": true }` in the JSON body; the typed client sends the query
parameter, which keeps existing callers of the mutation unchanged.

 */
export declare const useApplyLearnedRuleRetroactively: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof applyLearnedRuleRetroactively>>, TError, {
        id: string;
        params?: ApplyLearnedRuleRetroactivelyParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof applyLearnedRuleRetroactively>>, TError, {
    id: string;
    params?: ApplyLearnedRuleRetroactivelyParams;
}, TContext>;
export declare const getGetTransactionSplitsUrl: (id: string) => string;
export declare const getTransactionSplits: (id: string, options?: RequestInit) => Promise<TransactionSplits>;
export declare const getGetTransactionSplitsQueryKey: (id: string) => readonly [`/api/transactions/${string}/splits`];
export declare const getGetTransactionSplitsQueryOptions: <TData = Awaited<ReturnType<typeof getTransactionSplits>>, TError = ErrorType<void>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getTransactionSplits>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getTransactionSplits>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetTransactionSplitsQueryResult = NonNullable<Awaited<ReturnType<typeof getTransactionSplits>>>;
export type GetTransactionSplitsQueryError = ErrorType<void>;
export declare function useGetTransactionSplits<TData = Awaited<ReturnType<typeof getTransactionSplits>>, TError = ErrorType<void>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getTransactionSplits>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Replace-all. The parts must add up to the charge's amount to the cent;
the charge keeps its own category and becomes locked.

 */
export declare const getReplaceTransactionSplitsUrl: (id: string) => string;
export declare const replaceTransactionSplits: (id: string, replaceTransactionSplitsInput: ReplaceTransactionSplitsInput, options?: RequestInit) => Promise<TransactionSplits>;
export declare const getReplaceTransactionSplitsMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof replaceTransactionSplits>>, TError, {
        id: string;
        data: BodyType<ReplaceTransactionSplitsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof replaceTransactionSplits>>, TError, {
    id: string;
    data: BodyType<ReplaceTransactionSplitsInput>;
}, TContext>;
export type ReplaceTransactionSplitsMutationResult = NonNullable<Awaited<ReturnType<typeof replaceTransactionSplits>>>;
export type ReplaceTransactionSplitsMutationBody = BodyType<ReplaceTransactionSplitsInput>;
export type ReplaceTransactionSplitsMutationError = ErrorType<void>;
/**
 * @summary Replace-all. The parts must add up to the charge's amount to the cent;
the charge keeps its own category and becomes locked.

 */
export declare const useReplaceTransactionSplits: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof replaceTransactionSplits>>, TError, {
        id: string;
        data: BodyType<ReplaceTransactionSplitsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof replaceTransactionSplits>>, TError, {
    id: string;
    data: BodyType<ReplaceTransactionSplitsInput>;
}, TContext>;
export declare const getDeleteTransactionSplitsUrl: (id: string) => string;
export declare const deleteTransactionSplits: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteTransactionSplitsMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteTransactionSplits>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteTransactionSplits>>, TError, {
    id: string;
}, TContext>;
export type DeleteTransactionSplitsMutationResult = NonNullable<Awaited<ReturnType<typeof deleteTransactionSplits>>>;
export type DeleteTransactionSplitsMutationError = ErrorType<void>;
export declare const useDeleteTransactionSplits: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteTransactionSplits>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteTransactionSplits>>, TError, {
    id: string;
}, TContext>;
/**
 * (Watch W2) The caller's own row only. The phone is returned as its last four digits. `mode` is "live" only when the texting service is connected; otherwise "preview": nothing leaves, and the deliveries show what WOULD have been sent.
 * @summary My text settings, whether texting is connected, and the last 20 texts to me
 */
export declare const getGetWatchTextsUrl: () => string;
export declare const getWatchTexts: (options?: RequestInit) => Promise<WatchTexts>;
export declare const getGetWatchTextsQueryKey: () => readonly ["/api/watch/texts"];
export declare const getGetWatchTextsQueryOptions: <TData = Awaited<ReturnType<typeof getWatchTexts>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchTexts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchTexts>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchTextsQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchTexts>>>;
export type GetWatchTextsQueryError = ErrorType<unknown>;
/**
 * @summary My text settings, whether texting is connected, and the last 20 texts to me
 */
export declare function useGetWatchTexts<TData = Awaited<ReturnType<typeof getWatchTexts>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchTexts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Change my text toggles, quiet hours, morning time, greeting and sign-off name
 */
export declare const getUpdateWatchTextsUrl: () => string;
export declare const updateWatchTexts: (updateWatchTextsBody: UpdateWatchTextsBody, options?: RequestInit) => Promise<WatchTexts>;
export declare const getUpdateWatchTextsMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateWatchTexts>>, TError, {
        data: BodyType<UpdateWatchTextsBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateWatchTexts>>, TError, {
    data: BodyType<UpdateWatchTextsBody>;
}, TContext>;
export type UpdateWatchTextsMutationResult = NonNullable<Awaited<ReturnType<typeof updateWatchTexts>>>;
export type UpdateWatchTextsMutationBody = BodyType<UpdateWatchTextsBody>;
export type UpdateWatchTextsMutationError = ErrorType<void>;
/**
 * @summary Change my text toggles, quiet hours, morning time, greeting and sign-off name
 */
export declare const useUpdateWatchTexts: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateWatchTexts>>, TError, {
        data: BodyType<UpdateWatchTextsBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateWatchTexts>>, TError, {
    data: BodyType<UpdateWatchTextsBody>;
}, TContext>;
/**
 * @summary Send one test text to my verified number (at most 3 a day)
 */
export declare const getSendWatchTestTextUrl: () => string;
export declare const sendWatchTestText: (options?: RequestInit) => Promise<WatchTestTextResult>;
export declare const getSendWatchTestTextMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendWatchTestText>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof sendWatchTestText>>, TError, void, TContext>;
export type SendWatchTestTextMutationResult = NonNullable<Awaited<ReturnType<typeof sendWatchTestText>>>;
export type SendWatchTestTextMutationError = ErrorType<void>;
/**
 * @summary Send one test text to my verified number (at most 3 a day)
 */
export declare const useSendWatchTestText: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendWatchTestText>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof sendWatchTestText>>, TError, void, TContext>;
/**
 * @summary Send a 6-digit code to the number the member typed
 */
export declare const getStartWatchTextVerificationUrl: () => string;
export declare const startWatchTextVerification: (startWatchTextVerificationBody: StartWatchTextVerificationBody, options?: RequestInit) => Promise<StartWatchTextVerificationResult>;
export declare const getStartWatchTextVerificationMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof startWatchTextVerification>>, TError, {
        data: BodyType<StartWatchTextVerificationBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof startWatchTextVerification>>, TError, {
    data: BodyType<StartWatchTextVerificationBody>;
}, TContext>;
export type StartWatchTextVerificationMutationResult = NonNullable<Awaited<ReturnType<typeof startWatchTextVerification>>>;
export type StartWatchTextVerificationMutationBody = BodyType<StartWatchTextVerificationBody>;
export type StartWatchTextVerificationMutationError = ErrorType<void>;
/**
 * @summary Send a 6-digit code to the number the member typed
 */
export declare const useStartWatchTextVerification: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof startWatchTextVerification>>, TError, {
        data: BodyType<StartWatchTextVerificationBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof startWatchTextVerification>>, TError, {
    data: BodyType<StartWatchTextVerificationBody>;
}, TContext>;
/**
 * @summary Confirm the code; the number is then verified
 */
export declare const getConfirmWatchTextVerificationUrl: () => string;
export declare const confirmWatchTextVerification: (confirmWatchTextVerificationBody: ConfirmWatchTextVerificationBody, options?: RequestInit) => Promise<WatchTexts>;
export declare const getConfirmWatchTextVerificationMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof confirmWatchTextVerification>>, TError, {
        data: BodyType<ConfirmWatchTextVerificationBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof confirmWatchTextVerification>>, TError, {
    data: BodyType<ConfirmWatchTextVerificationBody>;
}, TContext>;
export type ConfirmWatchTextVerificationMutationResult = NonNullable<Awaited<ReturnType<typeof confirmWatchTextVerification>>>;
export type ConfirmWatchTextVerificationMutationBody = BodyType<ConfirmWatchTextVerificationBody>;
export type ConfirmWatchTextVerificationMutationError = ErrorType<void>;
/**
 * @summary Confirm the code; the number is then verified
 */
export declare const useConfirmWatchTextVerification: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof confirmWatchTextVerification>>, TError, {
        data: BodyType<ConfirmWatchTextVerificationBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof confirmWatchTextVerification>>, TError, {
    data: BodyType<ConfirmWatchTextVerificationBody>;
}, TContext>;
/**
 * @summary Each member's first name, whether verified, alerts on, greeting (owner only)
 */
export declare const getListWatchTextMembersUrl: () => string;
export declare const listWatchTextMembers: (options?: RequestInit) => Promise<WatchTextMemberList>;
export declare const getListWatchTextMembersQueryKey: () => readonly ["/api/watch/texts/members"];
export declare const getListWatchTextMembersQueryOptions: <TData = Awaited<ReturnType<typeof listWatchTextMembers>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listWatchTextMembers>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listWatchTextMembers>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListWatchTextMembersQueryResult = NonNullable<Awaited<ReturnType<typeof listWatchTextMembers>>>;
export type ListWatchTextMembersQueryError = ErrorType<void>;
/**
 * @summary Each member's first name, whether verified, alerts on, greeting (owner only)
 */
export declare function useListWatchTextMembers<TData = Awaited<ReturnType<typeof listWatchTextMembers>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listWatchTextMembers>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Set how the bot greets a member and who it speaks for (owner only; never the phone or the toggles)
 */
export declare const getUpdateWatchTextMemberUrl: (userId: string) => string;
export declare const updateWatchTextMember: (userId: string, updateWatchTextMemberBody: UpdateWatchTextMemberBody, options?: RequestInit) => Promise<WatchTextMember>;
export declare const getUpdateWatchTextMemberMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateWatchTextMember>>, TError, {
        userId: string;
        data: BodyType<UpdateWatchTextMemberBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateWatchTextMember>>, TError, {
    userId: string;
    data: BodyType<UpdateWatchTextMemberBody>;
}, TContext>;
export type UpdateWatchTextMemberMutationResult = NonNullable<Awaited<ReturnType<typeof updateWatchTextMember>>>;
export type UpdateWatchTextMemberMutationBody = BodyType<UpdateWatchTextMemberBody>;
export type UpdateWatchTextMemberMutationError = ErrorType<void>;
/**
 * @summary Set how the bot greets a member and who it speaks for (owner only; never the phone or the toggles)
 */
export declare const useUpdateWatchTextMember: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateWatchTextMember>>, TError, {
        userId: string;
        data: BodyType<UpdateWatchTextMemberBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateWatchTextMember>>, TError, {
    userId: string;
    data: BodyType<UpdateWatchTextMemberBody>;
}, TContext>;
/**
 * @summary My latest morning text (the words, and when), whether or not it was texted
 */
export declare const getGetWatchMorningUrl: () => string;
export declare const getWatchMorning: (options?: RequestInit) => Promise<WatchMorning>;
export declare const getGetWatchMorningQueryKey: () => readonly ["/api/watch/morning"];
export declare const getGetWatchMorningQueryOptions: <TData = Awaited<ReturnType<typeof getWatchMorning>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchMorning>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWatchMorning>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWatchMorningQueryResult = NonNullable<Awaited<ReturnType<typeof getWatchMorning>>>;
export type GetWatchMorningQueryError = ErrorType<unknown>;
/**
 * @summary My latest morning text (the words, and when), whether or not it was texted
 */
export declare function useGetWatchMorning<TData = Awaited<ReturnType<typeof getWatchMorning>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWatchMorning>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export {};
//# sourceMappingURL=api.d.ts.map