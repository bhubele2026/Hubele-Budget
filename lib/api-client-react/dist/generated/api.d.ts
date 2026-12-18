import type { QueryKey, UseMutationOptions, UseMutationResult, UseQueryOptions, UseQueryResult } from "@tanstack/react-query";
import type { AffordResult, AgentAction, AgentActionList, AgentFinding, AgentFindingList, AgentMonitorRunResult, AgentProposal, AgentProposalList, AgentRunList, AiBudget, AiConversation, AiConversationDetail, AiConversationList, AiUsageSummary, AllowancePlanDryRun, AllowancePlanSaved, AllowancePlanUpdate, AllowancePlans, AmexAnchor, AmexAnchorInput, AmexCardPayoffMode, AmexSummary, AmexWeeklyPayoff, AppliedCorrection, AppliedCorrections, ApplyLearnedRuleRetroactivelyParams, ApplyRetroactivelyResult, ApplyReviewProposalInput, ApplyReviewProposalParams, AvalancheExtra, AvalancheSchedule, AvalancheSettings, AvalancheSettingsInput, AvalancheWeekPayInput, AvalancheWeekPayRefusal, AvalancheWeekPayResult, AvalancheWeeklyPlan, BadgeCount, BankBalanceExplain, BankSnapshot, BankingAutoDone, BankingAutoSortResult, BankingCheckExplain, BankingNeedsYou, BankingReview, BehaviorFacts, BillsSummary, BudgetFacts, BudgetLine, BudgetLineInput, BudgetMonthDetail, BulkCreateDebtsFromPlaidRequest, BulkCreateDebtsFromPlaidResponse, BulkSetForecastFlagInput, BulkSetForecastFlagResult, BulkUpdateTransactionsInput, BulkUpdateTransactionsResult, CashSignal, CategorizationRunResult, CategorizationSettings, CategorizationSettingsInput, Category, CategoryDecision, CategoryInput, CategoryPatchInput, CheckInvitationInput, CheckInvitationResult, CleanupNonProdPlaidItems200, CloseForecastMonthBody, CorrectDecisionInput, CorrectionPreview, CorrectionRefusal, CorrectionUndo, CreateAllowancePlanBody, CreateAllowancePlanParams, CreateDebtFromPlaidAccount409, CreateDebtFromPlaidResult, CreateInvitationInput, CreateMappingRuleResponse, CreateTransactionInput, CreateTransactionResponse, CreateWeekAdjustmentBody, CreateWishlistItemBody, DashboardBudget, DashboardBudgetInput, DashboardSummary, Debt, DebtBalanceHistoryEntry, DebtInput, DebtLinkInput, DebtPaymentInput, DebtPaymentResult, DebtPlan, DebtPlanReconcileResult, DebtPlanSnapshotResult, DedupeTransactionsReport, DeleteAmexAnchor200, DeleteDashboardBudgetParams, DeleteMerchantAliasParams, DeleteMerchantAliasResult, DirectionRefusal, DuplicateTransactionCount, EvaluateAffordBody, ForecastBundle, ForecastClosedMonth, ForecastResolution, ForecastResolutionInput, ForecastResolutionUndoInput, ForecastResolutionUndone, ForecastSettings, ForecastSettingsInput, GetAmexSummaryParams, GetAmexWeeklyPayoffParams, GetBankingAutoDoneParams, GetBankingNeedsYouParams, GetBankingReviewParams, GetBillsSummaryParams, GetForecastCashSignalParams, GetForecastParams, GetMetricsParams, GetPeriodBreakdownParams, GetReportsBehaviorFactsParams, GetReportsBudgetFactsParams, GetReportsSpendingFactsParams, Goal, GoalAdjustBody, GoalCreate, GoalDeleteResult, GoalList, GoalMoveList, GoalMoveResult, GoalSpendBody, GoalSpendCandidateList, GoalUpdate, HealthStatus, ImportError, ImportHistory, ImportPreview, ImportRestorePreview, ImportRestoreResult, ImportSummary, ImportWorkbookBody, Invitation, LearnedRule, ListAgentActionsParams, ListAgentFindingsParams, ListAgentProposalsParams, ListAgentRunsParams, ListAiConversationsParams, ListCategorizationReviewParams, ListCategoryDecisionsParams, ListDashboardBudgetsParams, ListGoalMovesParams, ListGoalsParams, ListImportHistoryParams, ListPlaidLiabilityAccountsParams, ListRecapDeliveriesParams, ListRecapHistoryParams, ListTransactionsParams, ListWeeklySettlementsParams, MappingRule, MappingRuleHistory, MappingRuleInput, MappingRulePatternRecategorizePreview, MappingRulePatternRecategorizePreviewInput, MappingRuleRecategorizePreview, MappingRuleRecategorizePreviewInput, MeResponse, Member, MemoryItem, MemoryList, MetricsRecomputeResult, MetricsResponse, MoneyPosition, OpsJobRetryResult, OpsJobsReport, PeriodBreakdown, PinBudgetLineInput, PinBudgetMonthInput, PinResult, PlaidConsentRefreshResult, PlaidEnvironmentInfo, PlaidExchangeInput, PlaidItemDetail, PlaidLiabilityAccount, PlaidLinkToken, PlaidMalformedTokenSweepResult, PlaidSyncAttemptsResult, PlaidSyncInput, PlaidSyncResult, PlaidUpdateLinkTokenInput, PlanUnsafe, PreviewWorkbookImportBody, PutMemoryBody, PutMerchantAliasInput, PutMerchantAliasResult, RecapDeliveryItem, RecapError, RecapGenerateNowInput, RecapGenerateNowResult, RecapHistoryItem, RecapPauseInput, RecapPreview, RecapPreviewInput, RecapSettings, RecapSettingsInput, RecapTestSendResult, RecapVerifyConfirmInput, RecapVerifyStartInput, RecapVerifyStartResult, RecategorizeByPatternInput, RecategorizeByPatternResult, RecomputeMetricsParams, RecurringItem, RecurringItemInput, RefreshBankInput, ReopenWeekParams, ReorderMappingRulesInput, ReplaceTransactionSplitsInput, ReviewProposals, ReviewQueue, ReviewQueueCount, ReviewRefusal, ReviewResolution, RunBankingAutoSortParams, RunCategorizationInput, SeedDefaultBudgetResult, SendTransactionsToReviewInput, SendTransactionsToReviewResult, SetAmexCardPayoffModeBody, SetBankSnapshotInput, Settings, SettingsInput, SnapshotDebtPlanParams, SpendingFacts, Spine, SyncMinimumsResult, TestMappingRulesInput, TestMappingRulesResult, Transaction, TransactionInput, TransactionSplits, UncategorizeByIdsInput, UncategorizeByIdsResult, UndoDecisionResult, UpdateAiBudgetBody, UpdateLearnedRuleInput, UpdatePlaidImportCutoffDate200, UpdatePlaidImportCutoffDateBody, UpdateRecurringItemResponse, UpdateTransactionResponse, UpdateWishlistItemBody, VersionInfo, WaysBack, WeekAdjustment, WeeklySettlement, WeeklySettlementInput, WeeklySplit, WeeklySplitBody, WeeklySplitRefusal, WhatsNewMe, WhatsNewReadInput, WhatsNewReadReport, WhatsNewReadResult, WishlistEvaluationResult, WishlistItem, WishlistList } from "./api.schemas";
import { customFetch } from "../custom-fetch";
import type { ErrorType, BodyType } from "../custom-fetch";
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
 * @summary Stable per-deploy build identifier. The web bundle bakes the
same identifier at build time; a client poller compares the two
and prompts the user to reload when they differ (i.e. a new
version has been deployed). No auth — GET only.

 */
export declare const getGetVersionUrl: () => string;
export declare const getVersion: (options?: RequestInit) => Promise<VersionInfo>;
export declare const getGetVersionQueryKey: () => readonly ["/api/version"];
export declare const getGetVersionQueryOptions: <TData = Awaited<ReturnType<typeof getVersion>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getVersion>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getVersion>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetVersionQueryResult = NonNullable<Awaited<ReturnType<typeof getVersion>>>;
export type GetVersionQueryError = ErrorType<unknown>;
/**
 * @summary Stable per-deploy build identifier. The web bundle bakes the
same identifier at build time; a client poller compares the two
and prompts the user to reload when they differ (i.e. a new
version has been deployed). No auth — GET only.

 */
export declare function useGetVersion<TData = Awaited<ReturnType<typeof getVersion>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getVersion>>, TError, TData>;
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
 * @summary (AI-4b) The caller's own daily-recap text settings (created with defaults
on first read). Never carries the full phone number: only its last four digits.

 */
export declare const getGetRecapSettingsUrl: () => string;
export declare const getRecapSettings: (options?: RequestInit) => Promise<RecapSettings>;
export declare const getGetRecapSettingsQueryKey: () => readonly ["/api/recap/settings"];
export declare const getGetRecapSettingsQueryOptions: <TData = Awaited<ReturnType<typeof getRecapSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getRecapSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getRecapSettings>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetRecapSettingsQueryResult = NonNullable<Awaited<ReturnType<typeof getRecapSettings>>>;
export type GetRecapSettingsQueryError = ErrorType<unknown>;
/**
 * @summary (AI-4b) The caller's own daily-recap text settings (created with defaults
on first read). Never carries the full phone number: only its last four digits.

 */
export declare function useGetRecapSettings<TData = Awaited<ReturnType<typeof getRecapSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getRecapSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary (AI-4b) Change the caller's recap settings. Turning the recap on needs a
verified phone number and recorded consent, and not an opt-out.

 */
export declare const getUpdateRecapSettingsUrl: () => string;
export declare const updateRecapSettings: (recapSettingsInput: RecapSettingsInput, options?: RequestInit) => Promise<RecapSettings>;
export declare const getUpdateRecapSettingsMutationOptions: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateRecapSettings>>, TError, {
        data: BodyType<RecapSettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateRecapSettings>>, TError, {
    data: BodyType<RecapSettingsInput>;
}, TContext>;
export type UpdateRecapSettingsMutationResult = NonNullable<Awaited<ReturnType<typeof updateRecapSettings>>>;
export type UpdateRecapSettingsMutationBody = BodyType<RecapSettingsInput>;
export type UpdateRecapSettingsMutationError = ErrorType<RecapError>;
/**
 * @summary (AI-4b) Change the caller's recap settings. Turning the recap on needs a
verified phone number and recorded consent, and not an opt-out.

 */
export declare const useUpdateRecapSettings: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateRecapSettings>>, TError, {
        data: BodyType<RecapSettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateRecapSettings>>, TError, {
    data: BodyType<RecapSettingsInput>;
}, TContext>;
/**
 * @summary (AI-4b) Record consent and text a 6-digit code (valid 10 minutes, at most
3 starts per day) to the given US mobile number.

 */
export declare const getStartRecapVerificationUrl: () => string;
export declare const startRecapVerification: (recapVerifyStartInput: RecapVerifyStartInput, options?: RequestInit) => Promise<RecapVerifyStartResult>;
export declare const getStartRecapVerificationMutationOptions: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof startRecapVerification>>, TError, {
        data: BodyType<RecapVerifyStartInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof startRecapVerification>>, TError, {
    data: BodyType<RecapVerifyStartInput>;
}, TContext>;
export type StartRecapVerificationMutationResult = NonNullable<Awaited<ReturnType<typeof startRecapVerification>>>;
export type StartRecapVerificationMutationBody = BodyType<RecapVerifyStartInput>;
export type StartRecapVerificationMutationError = ErrorType<RecapError>;
/**
 * @summary (AI-4b) Record consent and text a 6-digit code (valid 10 minutes, at most
3 starts per day) to the given US mobile number.

 */
export declare const useStartRecapVerification: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof startRecapVerification>>, TError, {
        data: BodyType<RecapVerifyStartInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof startRecapVerification>>, TError, {
    data: BodyType<RecapVerifyStartInput>;
}, TContext>;
/**
 * @summary (AI-4b) Confirm the 6-digit code (5 tries per code). Marks the number verified.
 */
export declare const getConfirmRecapVerificationUrl: () => string;
export declare const confirmRecapVerification: (recapVerifyConfirmInput: RecapVerifyConfirmInput, options?: RequestInit) => Promise<RecapSettings>;
export declare const getConfirmRecapVerificationMutationOptions: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof confirmRecapVerification>>, TError, {
        data: BodyType<RecapVerifyConfirmInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof confirmRecapVerification>>, TError, {
    data: BodyType<RecapVerifyConfirmInput>;
}, TContext>;
export type ConfirmRecapVerificationMutationResult = NonNullable<Awaited<ReturnType<typeof confirmRecapVerification>>>;
export type ConfirmRecapVerificationMutationBody = BodyType<RecapVerifyConfirmInput>;
export type ConfirmRecapVerificationMutationError = ErrorType<RecapError>;
/**
 * @summary (AI-4b) Confirm the 6-digit code (5 tries per code). Marks the number verified.
 */
export declare const useConfirmRecapVerification: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof confirmRecapVerification>>, TError, {
        data: BodyType<RecapVerifyConfirmInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof confirmRecapVerification>>, TError, {
    data: BodyType<RecapVerifyConfirmInput>;
}, TContext>;
/**
 * @summary (AI-4b) Text the fixed test line to the caller's verified number (3 per day).
 */
export declare const getSendRecapTestUrl: () => string;
export declare const sendRecapTest: (options?: RequestInit) => Promise<RecapTestSendResult>;
export declare const getSendRecapTestMutationOptions: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendRecapTest>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof sendRecapTest>>, TError, void, TContext>;
export type SendRecapTestMutationResult = NonNullable<Awaited<ReturnType<typeof sendRecapTest>>>;
export type SendRecapTestMutationError = ErrorType<RecapError>;
/**
 * @summary (AI-4b) Text the fixed test line to the caller's verified number (3 per day).
 */
export declare const useSendRecapTest: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendRecapTest>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof sendRecapTest>>, TError, void, TContext>;
/**
 * @summary (AI-4b) Pause recap texts until the given time (null or a past time resumes).
 */
export declare const getPauseRecapUrl: () => string;
export declare const pauseRecap: (recapPauseInput: RecapPauseInput, options?: RequestInit) => Promise<RecapSettings>;
export declare const getPauseRecapMutationOptions: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof pauseRecap>>, TError, {
        data: BodyType<RecapPauseInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof pauseRecap>>, TError, {
    data: BodyType<RecapPauseInput>;
}, TContext>;
export type PauseRecapMutationResult = NonNullable<Awaited<ReturnType<typeof pauseRecap>>>;
export type PauseRecapMutationBody = BodyType<RecapPauseInput>;
export type PauseRecapMutationError = ErrorType<RecapError>;
/**
 * @summary (AI-4b) Pause recap texts until the given time (null or a past time resumes).
 */
export declare const usePauseRecap: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof pauseRecap>>, TError, {
        data: BodyType<RecapPauseInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof pauseRecap>>, TError, {
    data: BodyType<RecapPauseInput>;
}, TContext>;
/**
 * @summary (AI-4b) Opt out of recap texts and turn the recap off.
 */
export declare const getUnsubscribeRecapUrl: () => string;
export declare const unsubscribeRecap: (options?: RequestInit) => Promise<RecapSettings>;
export declare const getUnsubscribeRecapMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof unsubscribeRecap>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof unsubscribeRecap>>, TError, void, TContext>;
export type UnsubscribeRecapMutationResult = NonNullable<Awaited<ReturnType<typeof unsubscribeRecap>>>;
export type UnsubscribeRecapMutationError = ErrorType<unknown>;
/**
 * @summary (AI-4b) Opt out of recap texts and turn the recap off.
 */
export declare const useUnsubscribeRecap: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof unsubscribeRecap>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof unsubscribeRecap>>, TError, void, TContext>;
/**
 * @summary (AI-4b) The caller's most recent text deliveries (newest first, at most 30).
 */
export declare const getListRecapDeliveriesUrl: (params?: ListRecapDeliveriesParams) => string;
export declare const listRecapDeliveries: (params?: ListRecapDeliveriesParams, options?: RequestInit) => Promise<RecapDeliveryItem[]>;
export declare const getListRecapDeliveriesQueryKey: (params?: ListRecapDeliveriesParams) => readonly ["/api/recap/deliveries", ...ListRecapDeliveriesParams[]];
export declare const getListRecapDeliveriesQueryOptions: <TData = Awaited<ReturnType<typeof listRecapDeliveries>>, TError = ErrorType<unknown>>(params?: ListRecapDeliveriesParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listRecapDeliveries>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listRecapDeliveries>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListRecapDeliveriesQueryResult = NonNullable<Awaited<ReturnType<typeof listRecapDeliveries>>>;
export type ListRecapDeliveriesQueryError = ErrorType<unknown>;
/**
 * @summary (AI-4b) The caller's most recent text deliveries (newest first, at most 30).
 */
export declare function useListRecapDeliveries<TData = Awaited<ReturnType<typeof listRecapDeliveries>>, TError = ErrorType<unknown>>(params?: ListRecapDeliveriesParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listRecapDeliveries>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Builds the facts for the caller and returns both drafts. The model draft counts against the
household's daily `recap` call cap; it is null when AI is off, over budget, refused, or when
its text failed validation twice. With the demo provider the model text is a labelled fixture.
Nothing is stored and nothing is sent.

 * @summary (AI-4a) Draft the morning recap for a day without storing or sending it (model draft and template).
 */
export declare const getPreviewRecapUrl: () => string;
export declare const previewRecap: (recapPreviewInput?: RecapPreviewInput, options?: RequestInit) => Promise<RecapPreview>;
export declare const getPreviewRecapMutationOptions: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof previewRecap>>, TError, {
        data: BodyType<RecapPreviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof previewRecap>>, TError, {
    data: BodyType<RecapPreviewInput>;
}, TContext>;
export type PreviewRecapMutationResult = NonNullable<Awaited<ReturnType<typeof previewRecap>>>;
export type PreviewRecapMutationBody = BodyType<RecapPreviewInput>;
export type PreviewRecapMutationError = ErrorType<RecapError>;
/**
 * @summary (AI-4a) Draft the morning recap for a day without storing or sending it (model draft and template).
 */
export declare const usePreviewRecap: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof previewRecap>>, TError, {
        data: BodyType<RecapPreviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof previewRecap>>, TError, {
    data: BodyType<RecapPreviewInput>;
}, TContext>;
/**
 * @summary (AI-4a) The caller's most recent recaps, newest first (at most 30), with their delivery status.
 */
export declare const getListRecapHistoryUrl: (params?: ListRecapHistoryParams) => string;
export declare const listRecapHistory: (params?: ListRecapHistoryParams, options?: RequestInit) => Promise<RecapHistoryItem[]>;
export declare const getListRecapHistoryQueryKey: (params?: ListRecapHistoryParams) => readonly ["/api/recap/history", ...ListRecapHistoryParams[]];
export declare const getListRecapHistoryQueryOptions: <TData = Awaited<ReturnType<typeof listRecapHistory>>, TError = ErrorType<unknown>>(params?: ListRecapHistoryParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listRecapHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listRecapHistory>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListRecapHistoryQueryResult = NonNullable<Awaited<ReturnType<typeof listRecapHistory>>>;
export type ListRecapHistoryQueryError = ErrorType<unknown>;
/**
 * @summary (AI-4a) The caller's most recent recaps, newest first (at most 30), with their delivery status.
 */
export declare function useListRecapHistory<TData = Awaited<ReturnType<typeof listRecapHistory>>, TError = ErrorType<unknown>>(params?: ListRecapHistoryParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listRecapHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary (AI-4a) Owner only. Generate and store a member's recap for a day now (ops); does not send it.
 */
export declare const getGenerateRecapNowUrl: () => string;
export declare const generateRecapNow: (recapGenerateNowInput?: RecapGenerateNowInput, options?: RequestInit) => Promise<RecapGenerateNowResult>;
export declare const getGenerateRecapNowMutationOptions: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof generateRecapNow>>, TError, {
        data: BodyType<RecapGenerateNowInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof generateRecapNow>>, TError, {
    data: BodyType<RecapGenerateNowInput>;
}, TContext>;
export type GenerateRecapNowMutationResult = NonNullable<Awaited<ReturnType<typeof generateRecapNow>>>;
export type GenerateRecapNowMutationBody = BodyType<RecapGenerateNowInput>;
export type GenerateRecapNowMutationError = ErrorType<RecapError>;
/**
 * @summary (AI-4a) Owner only. Generate and store a member's recap for a day now (ops); does not send it.
 */
export declare const useGenerateRecapNow: <TError = ErrorType<RecapError>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof generateRecapNow>>, TError, {
        data: BodyType<RecapGenerateNowInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof generateRecapNow>>, TError, {
    data: BodyType<RecapGenerateNowInput>;
}, TContext>;
/**
 * @summary Dashboard summary
 */
export declare const getGetDashboardUrl: () => string;
export declare const getDashboard: (options?: RequestInit) => Promise<DashboardSummary>;
export declare const getGetDashboardQueryKey: () => readonly ["/api/dashboard"];
export declare const getGetDashboardQueryOptions: <TData = Awaited<ReturnType<typeof getDashboard>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getDashboard>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getDashboard>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetDashboardQueryResult = NonNullable<Awaited<ReturnType<typeof getDashboard>>>;
export type GetDashboardQueryError = ErrorType<unknown>;
/**
 * @summary Dashboard summary
 */
export declare function useGetDashboard<TData = Awaited<ReturnType<typeof getDashboard>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getDashboard>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getListTransactionsUrl: (params?: ListTransactionsParams) => string;
export declare const listTransactions: (params?: ListTransactionsParams, options?: RequestInit) => Promise<Transaction[]>;
export declare const getListTransactionsQueryKey: (params?: ListTransactionsParams) => readonly ["/api/transactions", ...ListTransactionsParams[]];
export declare const getListTransactionsQueryOptions: <TData = Awaited<ReturnType<typeof listTransactions>>, TError = ErrorType<unknown>>(params?: ListTransactionsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listTransactions>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listTransactions>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListTransactionsQueryResult = NonNullable<Awaited<ReturnType<typeof listTransactions>>>;
export type ListTransactionsQueryError = ErrorType<unknown>;
export declare function useListTransactions<TData = Awaited<ReturnType<typeof listTransactions>>, TError = ErrorType<unknown>>(params?: ListTransactionsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listTransactions>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getCreateTransactionUrl: () => string;
export declare const createTransaction: (createTransactionInput: CreateTransactionInput, options?: RequestInit) => Promise<CreateTransactionResponse>;
export declare const getCreateTransactionMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createTransaction>>, TError, {
        data: BodyType<CreateTransactionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createTransaction>>, TError, {
    data: BodyType<CreateTransactionInput>;
}, TContext>;
export type CreateTransactionMutationResult = NonNullable<Awaited<ReturnType<typeof createTransaction>>>;
export type CreateTransactionMutationBody = BodyType<CreateTransactionInput>;
export type CreateTransactionMutationError = ErrorType<unknown>;
export declare const useCreateTransaction: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createTransaction>>, TError, {
        data: BodyType<CreateTransactionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createTransaction>>, TError, {
    data: BodyType<CreateTransactionInput>;
}, TContext>;
export declare const getUpdateTransactionUrl: (id: string) => string;
export declare const updateTransaction: (id: string, transactionInput: TransactionInput, options?: RequestInit) => Promise<UpdateTransactionResponse>;
export declare const getUpdateTransactionMutationOptions: <TError = ErrorType<ReviewRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateTransaction>>, TError, {
        id: string;
        data: BodyType<TransactionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateTransaction>>, TError, {
    id: string;
    data: BodyType<TransactionInput>;
}, TContext>;
export type UpdateTransactionMutationResult = NonNullable<Awaited<ReturnType<typeof updateTransaction>>>;
export type UpdateTransactionMutationBody = BodyType<TransactionInput>;
export type UpdateTransactionMutationError = ErrorType<ReviewRefusal>;
export declare const useUpdateTransaction: <TError = ErrorType<ReviewRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateTransaction>>, TError, {
        id: string;
        data: BodyType<TransactionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateTransaction>>, TError, {
    id: string;
    data: BodyType<TransactionInput>;
}, TContext>;
export declare const getDeleteTransactionUrl: (id: string) => string;
export declare const deleteTransaction: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteTransactionMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteTransaction>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteTransaction>>, TError, {
    id: string;
}, TContext>;
export type DeleteTransactionMutationResult = NonNullable<Awaited<ReturnType<typeof deleteTransaction>>>;
export type DeleteTransactionMutationError = ErrorType<unknown>;
export declare const useDeleteTransaction: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteTransaction>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteTransaction>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Clear the `isTransferUserOverridden` flag on a single transaction so
that the next Plaid sync (or XLSX import pass) can
re-apply the description+PFC auto-Transfer heuristic to it. Used by
the "Reset to auto" affordance surfaced in the row's Edit dialog
when the user has previously toggled the Transfer flag manually.

 */
export declare const getClearTransferOverrideUrl: (id: string) => string;
export declare const clearTransferOverride: (id: string, options?: RequestInit) => Promise<Transaction>;
export declare const getClearTransferOverrideMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof clearTransferOverride>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof clearTransferOverride>>, TError, {
    id: string;
}, TContext>;
export type ClearTransferOverrideMutationResult = NonNullable<Awaited<ReturnType<typeof clearTransferOverride>>>;
export type ClearTransferOverrideMutationError = ErrorType<void>;
/**
 * @summary Clear the `isTransferUserOverridden` flag on a single transaction so
that the next Plaid sync (or XLSX import pass) can
re-apply the description+PFC auto-Transfer heuristic to it. Used by
the "Reset to auto" affordance surfaced in the row's Edit dialog
when the user has previously toggled the Transfer flag manually.

 */
export declare const useClearTransferOverride: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof clearTransferOverride>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof clearTransferOverride>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Bulk re-categorize past transactions whose description matches a
mapping rule's pattern and that currently sit in the rule's old
category. Used by the "apply this rule to past transactions too"
prompt that surfaces after the auto-relearn flow repoints a seed
rule (e.g. an Amex/Cap One/Discover debt-payment rule moving from
"Misc / Buffer" onto the user's real per-debt category).

 */
export declare const getRecategorizeTransactionsByPatternUrl: () => string;
export declare const recategorizeTransactionsByPattern: (recategorizeByPatternInput: RecategorizeByPatternInput, options?: RequestInit) => Promise<RecategorizeByPatternResult>;
export declare const getRecategorizeTransactionsByPatternMutationOptions: <TError = ErrorType<DirectionRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof recategorizeTransactionsByPattern>>, TError, {
        data: BodyType<RecategorizeByPatternInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof recategorizeTransactionsByPattern>>, TError, {
    data: BodyType<RecategorizeByPatternInput>;
}, TContext>;
export type RecategorizeTransactionsByPatternMutationResult = NonNullable<Awaited<ReturnType<typeof recategorizeTransactionsByPattern>>>;
export type RecategorizeTransactionsByPatternMutationBody = BodyType<RecategorizeByPatternInput>;
export type RecategorizeTransactionsByPatternMutationError = ErrorType<DirectionRefusal>;
/**
 * @summary Bulk re-categorize past transactions whose description matches a
mapping rule's pattern and that currently sit in the rule's old
category. Used by the "apply this rule to past transactions too"
prompt that surfaces after the auto-relearn flow repoints a seed
rule (e.g. an Amex/Cap One/Discover debt-payment rule moving from
"Misc / Buffer" onto the user's real per-debt category).

 */
export declare const useRecategorizeTransactionsByPattern: <TError = ErrorType<DirectionRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof recategorizeTransactionsByPattern>>, TError, {
        data: BodyType<RecategorizeByPatternInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof recategorizeTransactionsByPattern>>, TError, {
    data: BodyType<RecategorizeByPatternInput>;
}, TContext>;
/**
 * @summary (#888) Set or update a friendly merchant name (alias) for a
transaction's stable signature. The caller passes the raw bank
`description` (the server owns signature derivation so client and
server can never drift) plus the desired `alias`. The alias is
household-scoped and keyed on the signature, so it applies to every
current AND future transaction that shares the same signature. The
response reports how many existing transactions share the signature
so the UI can say "applies to N transactions".

 */
export declare const getPutMerchantAliasUrl: () => string;
export declare const putMerchantAlias: (putMerchantAliasInput: PutMerchantAliasInput, options?: RequestInit) => Promise<PutMerchantAliasResult>;
export declare const getPutMerchantAliasMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof putMerchantAlias>>, TError, {
        data: BodyType<PutMerchantAliasInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof putMerchantAlias>>, TError, {
    data: BodyType<PutMerchantAliasInput>;
}, TContext>;
export type PutMerchantAliasMutationResult = NonNullable<Awaited<ReturnType<typeof putMerchantAlias>>>;
export type PutMerchantAliasMutationBody = BodyType<PutMerchantAliasInput>;
export type PutMerchantAliasMutationError = ErrorType<void>;
/**
 * @summary (#888) Set or update a friendly merchant name (alias) for a
transaction's stable signature. The caller passes the raw bank
`description` (the server owns signature derivation so client and
server can never drift) plus the desired `alias`. The alias is
household-scoped and keyed on the signature, so it applies to every
current AND future transaction that shares the same signature. The
response reports how many existing transactions share the signature
so the UI can say "applies to N transactions".

 */
export declare const usePutMerchantAlias: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof putMerchantAlias>>, TError, {
        data: BodyType<PutMerchantAliasInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof putMerchantAlias>>, TError, {
    data: BodyType<PutMerchantAliasInput>;
}, TContext>;
/**
 * @summary (#888) Remove a merchant alias, resetting the row headline back to the
deterministic bank-default name (cleanMerchant). Idempotent — deleting
a non-existent alias succeeds as a no-op.

 */
export declare const getDeleteMerchantAliasUrl: (params: DeleteMerchantAliasParams) => string;
export declare const deleteMerchantAlias: (params: DeleteMerchantAliasParams, options?: RequestInit) => Promise<DeleteMerchantAliasResult>;
export declare const getDeleteMerchantAliasMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteMerchantAlias>>, TError, {
        params: DeleteMerchantAliasParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteMerchantAlias>>, TError, {
    params: DeleteMerchantAliasParams;
}, TContext>;
export type DeleteMerchantAliasMutationResult = NonNullable<Awaited<ReturnType<typeof deleteMerchantAlias>>>;
export type DeleteMerchantAliasMutationError = ErrorType<unknown>;
/**
 * @summary (#888) Remove a merchant alias, resetting the row headline back to the
deterministic bank-default name (cleanMerchant). Idempotent — deleting
a non-existent alias succeeds as a no-op.

 */
export declare const useDeleteMerchantAlias: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteMerchantAlias>>, TError, {
        params: DeleteMerchantAliasParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteMerchantAlias>>, TError, {
    params: DeleteMerchantAliasParams;
}, TContext>;
/**
 * @summary Bulk clear the categoryId on a list of transactions, scoped by an
optional `fromCategoryId` guard so manual edits made between the
original recategorize and the Undo click are preserved. Used by the
"Rule added · moved N past transactions" toast on the Mapping Rules
page so the user can one-click Undo a freshly-added rule's bulk
sweep — the existing /transactions/recategorize-by-pattern endpoint
can't model the swap because it requires a non-null toCategoryId.
Reusable for any future "from anywhere" bulk that needs a null
target.

 */
export declare const getUncategorizeTransactionsByIdsUrl: () => string;
export declare const uncategorizeTransactionsByIds: (uncategorizeByIdsInput: UncategorizeByIdsInput, options?: RequestInit) => Promise<UncategorizeByIdsResult>;
export declare const getUncategorizeTransactionsByIdsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof uncategorizeTransactionsByIds>>, TError, {
        data: BodyType<UncategorizeByIdsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof uncategorizeTransactionsByIds>>, TError, {
    data: BodyType<UncategorizeByIdsInput>;
}, TContext>;
export type UncategorizeTransactionsByIdsMutationResult = NonNullable<Awaited<ReturnType<typeof uncategorizeTransactionsByIds>>>;
export type UncategorizeTransactionsByIdsMutationBody = BodyType<UncategorizeByIdsInput>;
export type UncategorizeTransactionsByIdsMutationError = ErrorType<unknown>;
/**
 * @summary Bulk clear the categoryId on a list of transactions, scoped by an
optional `fromCategoryId` guard so manual edits made between the
original recategorize and the Undo click are preserved. Used by the
"Rule added · moved N past transactions" toast on the Mapping Rules
page so the user can one-click Undo a freshly-added rule's bulk
sweep — the existing /transactions/recategorize-by-pattern endpoint
can't model the swap because it requires a non-null toCategoryId.
Reusable for any future "from anywhere" bulk that needs a null
target.

 */
export declare const useUncategorizeTransactionsByIds: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof uncategorizeTransactionsByIds>>, TError, {
        data: BodyType<UncategorizeByIdsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof uncategorizeTransactionsByIds>>, TError, {
    data: BodyType<UncategorizeByIdsInput>;
}, TContext>;
/**
 * @summary Apply the same patch to a list of transactions in a single
request. Replaces the per-row PATCH /transactions/{id} fan-out
used by the Amex / All-transactions bulk action bar (bulk
recategorize, bulk bucket, bulk owed-by, bulk reimbursable,
bulk reviewed) so a 500-row selection costs one round-trip
instead of 500. The patch is the same shape as TransactionInput
but only the fields the caller wants changed should be set —
omitted fields are left alone. Unlike the per-row PATCH this
endpoint does NOT trigger the auto-learn mapping-rule flow:
bulk recategorize is an explicit user-driven action and the
rule-learning toast is only meaningful for one-off edits.

 */
export declare const getBulkUpdateTransactionsUrl: () => string;
export declare const bulkUpdateTransactions: (bulkUpdateTransactionsInput: BulkUpdateTransactionsInput, options?: RequestInit) => Promise<BulkUpdateTransactionsResult>;
export declare const getBulkUpdateTransactionsMutationOptions: <TError = ErrorType<DirectionRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof bulkUpdateTransactions>>, TError, {
        data: BodyType<BulkUpdateTransactionsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof bulkUpdateTransactions>>, TError, {
    data: BodyType<BulkUpdateTransactionsInput>;
}, TContext>;
export type BulkUpdateTransactionsMutationResult = NonNullable<Awaited<ReturnType<typeof bulkUpdateTransactions>>>;
export type BulkUpdateTransactionsMutationBody = BodyType<BulkUpdateTransactionsInput>;
export type BulkUpdateTransactionsMutationError = ErrorType<DirectionRefusal>;
/**
 * @summary Apply the same patch to a list of transactions in a single
request. Replaces the per-row PATCH /transactions/{id} fan-out
used by the Amex / All-transactions bulk action bar (bulk
recategorize, bulk bucket, bulk owed-by, bulk reimbursable,
bulk reviewed) so a 500-row selection costs one round-trip
instead of 500. The patch is the same shape as TransactionInput
but only the fields the caller wants changed should be set —
omitted fields are left alone. Unlike the per-row PATCH this
endpoint does NOT trigger the auto-learn mapping-rule flow:
bulk recategorize is an explicit user-driven action and the
rule-learning toast is only meaningful for one-off edits.

 */
export declare const useBulkUpdateTransactions: <TError = ErrorType<DirectionRefusal>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof bulkUpdateTransactions>>, TError, {
        data: BodyType<BulkUpdateTransactionsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof bulkUpdateTransactions>>, TError, {
    data: BodyType<BulkUpdateTransactionsInput>;
}, TContext>;
/**
 * @summary (#762 — Phase B) Promote up to 200 transactions into the Review
workflow by stamping `sent_to_review_at = NOW()`. The Chase /
Amex / source-of-truth views are unaffected — only the Review
pipeline on /forecast filters on the column. Rows already sent
are silently skipped. Scoped to the caller's household so other
households' ids are no-ops.

 */
export declare const getSendTransactionsToReviewUrl: () => string;
export declare const sendTransactionsToReview: (sendTransactionsToReviewInput: SendTransactionsToReviewInput, options?: RequestInit) => Promise<SendTransactionsToReviewResult>;
export declare const getSendTransactionsToReviewMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendTransactionsToReview>>, TError, {
        data: BodyType<SendTransactionsToReviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof sendTransactionsToReview>>, TError, {
    data: BodyType<SendTransactionsToReviewInput>;
}, TContext>;
export type SendTransactionsToReviewMutationResult = NonNullable<Awaited<ReturnType<typeof sendTransactionsToReview>>>;
export type SendTransactionsToReviewMutationBody = BodyType<SendTransactionsToReviewInput>;
export type SendTransactionsToReviewMutationError = ErrorType<unknown>;
/**
 * @summary (#762 — Phase B) Promote up to 200 transactions into the Review
workflow by stamping `sent_to_review_at = NOW()`. The Chase /
Amex / source-of-truth views are unaffected — only the Review
pipeline on /forecast filters on the column. Rows already sent
are silently skipped. Scoped to the caller's household so other
households' ids are no-ops.

 */
export declare const useSendTransactionsToReview: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendTransactionsToReview>>, TError, {
        data: BodyType<SendTransactionsToReviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof sendTransactionsToReview>>, TError, {
    data: BodyType<SendTransactionsToReviewInput>;
}, TContext>;
/**
 * @summary (#762 — Phase B) Reverse a Send-to-Review by clearing
`sent_to_review_at = NULL` on up to 200 transactions. Used by
the 5-second "Undo" affordance on the success toast and by the
symmetric Review-tab "unsend" flow. Same household scoping and
batch ceiling as /transactions/send-to-review.

 */
export declare const getUnsendTransactionsFromReviewUrl: () => string;
export declare const unsendTransactionsFromReview: (sendTransactionsToReviewInput: SendTransactionsToReviewInput, options?: RequestInit) => Promise<SendTransactionsToReviewResult>;
export declare const getUnsendTransactionsFromReviewMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof unsendTransactionsFromReview>>, TError, {
        data: BodyType<SendTransactionsToReviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof unsendTransactionsFromReview>>, TError, {
    data: BodyType<SendTransactionsToReviewInput>;
}, TContext>;
export type UnsendTransactionsFromReviewMutationResult = NonNullable<Awaited<ReturnType<typeof unsendTransactionsFromReview>>>;
export type UnsendTransactionsFromReviewMutationBody = BodyType<SendTransactionsToReviewInput>;
export type UnsendTransactionsFromReviewMutationError = ErrorType<unknown>;
/**
 * @summary (#762 — Phase B) Reverse a Send-to-Review by clearing
`sent_to_review_at = NULL` on up to 200 transactions. Used by
the 5-second "Undo" affordance on the success toast and by the
symmetric Review-tab "unsend" flow. Same household scoping and
batch ceiling as /transactions/send-to-review.

 */
export declare const useUnsendTransactionsFromReview: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof unsendTransactionsFromReview>>, TError, {
        data: BodyType<SendTransactionsToReviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof unsendTransactionsFromReview>>, TError, {
    data: BodyType<SendTransactionsToReviewInput>;
}, TContext>;
/**
 * @summary Bulk set the forecast_flag on a list of transactions to a target
boolean value. Returns the ids that were actually flipped (rows
whose flag already matched the target are skipped) so the client
can offer a one-click Undo on the success toast that's safe even
when the user has since toggled some of the rows back manually.

 */
export declare const getBulkSetForecastFlagUrl: () => string;
export declare const bulkSetForecastFlag: (bulkSetForecastFlagInput: BulkSetForecastFlagInput, options?: RequestInit) => Promise<BulkSetForecastFlagResult>;
export declare const getBulkSetForecastFlagMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof bulkSetForecastFlag>>, TError, {
        data: BodyType<BulkSetForecastFlagInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof bulkSetForecastFlag>>, TError, {
    data: BodyType<BulkSetForecastFlagInput>;
}, TContext>;
export type BulkSetForecastFlagMutationResult = NonNullable<Awaited<ReturnType<typeof bulkSetForecastFlag>>>;
export type BulkSetForecastFlagMutationBody = BodyType<BulkSetForecastFlagInput>;
export type BulkSetForecastFlagMutationError = ErrorType<unknown>;
/**
 * @summary Bulk set the forecast_flag on a list of transactions to a target
boolean value. Returns the ids that were actually flipped (rows
whose flag already matched the target are skipped) so the client
can offer a one-click Undo on the success toast that's safe even
when the user has since toggled some of the rows back manually.

 */
export declare const useBulkSetForecastFlag: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof bulkSetForecastFlag>>, TError, {
        data: BodyType<BulkSetForecastFlagInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof bulkSetForecastFlag>>, TError, {
    data: BodyType<BulkSetForecastFlagInput>;
}, TContext>;
export declare const getListDebtsUrl: () => string;
export declare const listDebts: (options?: RequestInit) => Promise<Debt[]>;
export declare const getListDebtsQueryKey: () => readonly ["/api/debts"];
export declare const getListDebtsQueryOptions: <TData = Awaited<ReturnType<typeof listDebts>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listDebts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listDebts>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListDebtsQueryResult = NonNullable<Awaited<ReturnType<typeof listDebts>>>;
export type ListDebtsQueryError = ErrorType<unknown>;
export declare function useListDebts<TData = Awaited<ReturnType<typeof listDebts>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listDebts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getCreateDebtUrl: () => string;
export declare const createDebt: (debtInput: DebtInput, options?: RequestInit) => Promise<Debt>;
export declare const getCreateDebtMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createDebt>>, TError, {
        data: BodyType<DebtInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createDebt>>, TError, {
    data: BodyType<DebtInput>;
}, TContext>;
export type CreateDebtMutationResult = NonNullable<Awaited<ReturnType<typeof createDebt>>>;
export type CreateDebtMutationBody = BodyType<DebtInput>;
export type CreateDebtMutationError = ErrorType<unknown>;
export declare const useCreateDebt: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createDebt>>, TError, {
        data: BodyType<DebtInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createDebt>>, TError, {
    data: BodyType<DebtInput>;
}, TContext>;
export declare const getLinkDebtToPlaidUrl: (id: string) => string;
export declare const linkDebtToPlaid: (id: string, debtLinkInput: DebtLinkInput, options?: RequestInit) => Promise<Debt>;
export declare const getLinkDebtToPlaidMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof linkDebtToPlaid>>, TError, {
        id: string;
        data: BodyType<DebtLinkInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof linkDebtToPlaid>>, TError, {
    id: string;
    data: BodyType<DebtLinkInput>;
}, TContext>;
export type LinkDebtToPlaidMutationResult = NonNullable<Awaited<ReturnType<typeof linkDebtToPlaid>>>;
export type LinkDebtToPlaidMutationBody = BodyType<DebtLinkInput>;
export type LinkDebtToPlaidMutationError = ErrorType<unknown>;
export declare const useLinkDebtToPlaid: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof linkDebtToPlaid>>, TError, {
        id: string;
        data: BodyType<DebtLinkInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof linkDebtToPlaid>>, TError, {
    id: string;
    data: BodyType<DebtLinkInput>;
}, TContext>;
export declare const getUnlinkDebtFromPlaidUrl: (id: string) => string;
export declare const unlinkDebtFromPlaid: (id: string, options?: RequestInit) => Promise<Debt>;
export declare const getUnlinkDebtFromPlaidMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof unlinkDebtFromPlaid>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof unlinkDebtFromPlaid>>, TError, {
    id: string;
}, TContext>;
export type UnlinkDebtFromPlaidMutationResult = NonNullable<Awaited<ReturnType<typeof unlinkDebtFromPlaid>>>;
export type UnlinkDebtFromPlaidMutationError = ErrorType<unknown>;
export declare const useUnlinkDebtFromPlaid: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof unlinkDebtFromPlaid>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof unlinkDebtFromPlaid>>, TError, {
    id: string;
}, TContext>;
export declare const getRefreshDebtFromPlaidUrl: (id: string) => string;
export declare const refreshDebtFromPlaid: (id: string, options?: RequestInit) => Promise<Debt>;
export declare const getRefreshDebtFromPlaidMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof refreshDebtFromPlaid>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof refreshDebtFromPlaid>>, TError, {
    id: string;
}, TContext>;
export type RefreshDebtFromPlaidMutationResult = NonNullable<Awaited<ReturnType<typeof refreshDebtFromPlaid>>>;
export type RefreshDebtFromPlaidMutationError = ErrorType<unknown>;
export declare const useRefreshDebtFromPlaid: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof refreshDebtFromPlaid>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof refreshDebtFromPlaid>>, TError, {
    id: string;
}, TContext>;
export declare const getListPlaidLiabilityAccountsUrl: (params?: ListPlaidLiabilityAccountsParams) => string;
export declare const listPlaidLiabilityAccounts: (params?: ListPlaidLiabilityAccountsParams, options?: RequestInit) => Promise<PlaidLiabilityAccount[]>;
export declare const getListPlaidLiabilityAccountsQueryKey: (params?: ListPlaidLiabilityAccountsParams) => readonly ["/api/plaid/liability-accounts", ...ListPlaidLiabilityAccountsParams[]];
export declare const getListPlaidLiabilityAccountsQueryOptions: <TData = Awaited<ReturnType<typeof listPlaidLiabilityAccounts>>, TError = ErrorType<unknown>>(params?: ListPlaidLiabilityAccountsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listPlaidLiabilityAccounts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listPlaidLiabilityAccounts>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListPlaidLiabilityAccountsQueryResult = NonNullable<Awaited<ReturnType<typeof listPlaidLiabilityAccounts>>>;
export type ListPlaidLiabilityAccountsQueryError = ErrorType<unknown>;
export declare function useListPlaidLiabilityAccounts<TData = Awaited<ReturnType<typeof listPlaidLiabilityAccounts>>, TError = ErrorType<unknown>>(params?: ListPlaidLiabilityAccountsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listPlaidLiabilityAccounts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getCreateDebtFromPlaidAccountUrl: (plaidAccountId: string) => string;
export declare const createDebtFromPlaidAccount: (plaidAccountId: string, options?: RequestInit) => Promise<CreateDebtFromPlaidResult>;
export declare const getCreateDebtFromPlaidAccountMutationOptions: <TError = ErrorType<CreateDebtFromPlaidAccount409>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createDebtFromPlaidAccount>>, TError, {
        plaidAccountId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createDebtFromPlaidAccount>>, TError, {
    plaidAccountId: string;
}, TContext>;
export type CreateDebtFromPlaidAccountMutationResult = NonNullable<Awaited<ReturnType<typeof createDebtFromPlaidAccount>>>;
export type CreateDebtFromPlaidAccountMutationError = ErrorType<CreateDebtFromPlaidAccount409>;
export declare const useCreateDebtFromPlaidAccount: <TError = ErrorType<CreateDebtFromPlaidAccount409>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createDebtFromPlaidAccount>>, TError, {
        plaidAccountId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createDebtFromPlaidAccount>>, TError, {
    plaidAccountId: string;
}, TContext>;
export declare const getBulkCreateDebtsFromPlaidAccountsUrl: () => string;
export declare const bulkCreateDebtsFromPlaidAccounts: (bulkCreateDebtsFromPlaidRequest: BulkCreateDebtsFromPlaidRequest, options?: RequestInit) => Promise<BulkCreateDebtsFromPlaidResponse>;
export declare const getBulkCreateDebtsFromPlaidAccountsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof bulkCreateDebtsFromPlaidAccounts>>, TError, {
        data: BodyType<BulkCreateDebtsFromPlaidRequest>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof bulkCreateDebtsFromPlaidAccounts>>, TError, {
    data: BodyType<BulkCreateDebtsFromPlaidRequest>;
}, TContext>;
export type BulkCreateDebtsFromPlaidAccountsMutationResult = NonNullable<Awaited<ReturnType<typeof bulkCreateDebtsFromPlaidAccounts>>>;
export type BulkCreateDebtsFromPlaidAccountsMutationBody = BodyType<BulkCreateDebtsFromPlaidRequest>;
export type BulkCreateDebtsFromPlaidAccountsMutationError = ErrorType<unknown>;
export declare const useBulkCreateDebtsFromPlaidAccounts: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof bulkCreateDebtsFromPlaidAccounts>>, TError, {
        data: BodyType<BulkCreateDebtsFromPlaidRequest>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof bulkCreateDebtsFromPlaidAccounts>>, TError, {
    data: BodyType<BulkCreateDebtsFromPlaidRequest>;
}, TContext>;
/**
 * @summary All recorded balance snapshots for the current user's debts
 */
export declare const getListDebtBalanceHistoryUrl: () => string;
export declare const listDebtBalanceHistory: (options?: RequestInit) => Promise<DebtBalanceHistoryEntry[]>;
export declare const getListDebtBalanceHistoryQueryKey: () => readonly ["/api/debts/balance-history"];
export declare const getListDebtBalanceHistoryQueryOptions: <TData = Awaited<ReturnType<typeof listDebtBalanceHistory>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listDebtBalanceHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listDebtBalanceHistory>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListDebtBalanceHistoryQueryResult = NonNullable<Awaited<ReturnType<typeof listDebtBalanceHistory>>>;
export type ListDebtBalanceHistoryQueryError = ErrorType<unknown>;
/**
 * @summary All recorded balance snapshots for the current user's debts
 */
export declare function useListDebtBalanceHistory<TData = Awaited<ReturnType<typeof listDebtBalanceHistory>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listDebtBalanceHistory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getSyncDebtMinimumsUrl: () => string;
export declare const syncDebtMinimums: (options?: RequestInit) => Promise<SyncMinimumsResult>;
export declare const getSyncDebtMinimumsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof syncDebtMinimums>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof syncDebtMinimums>>, TError, void, TContext>;
export type SyncDebtMinimumsMutationResult = NonNullable<Awaited<ReturnType<typeof syncDebtMinimums>>>;
export type SyncDebtMinimumsMutationError = ErrorType<unknown>;
export declare const useSyncDebtMinimums: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof syncDebtMinimums>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof syncDebtMinimums>>, TError, void, TContext>;
/**
 * @summary Resolved monthly extra-payment amount
 */
export declare const getGetAvalancheExtraUrl: () => string;
export declare const getAvalancheExtra: (options?: RequestInit) => Promise<AvalancheExtra>;
export declare const getGetAvalancheExtraQueryKey: () => readonly ["/api/avalanche/extra"];
export declare const getGetAvalancheExtraQueryOptions: <TData = Awaited<ReturnType<typeof getAvalancheExtra>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAvalancheExtra>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAvalancheExtra>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAvalancheExtraQueryResult = NonNullable<Awaited<ReturnType<typeof getAvalancheExtra>>>;
export type GetAvalancheExtraQueryError = ErrorType<unknown>;
/**
 * @summary Resolved monthly extra-payment amount
 */
export declare function useGetAvalancheExtra<TData = Awaited<ReturnType<typeof getAvalancheExtra>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAvalancheExtra>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getCreateDebtPaymentUrl: (id: string) => string;
export declare const createDebtPayment: (id: string, debtPaymentInput: DebtPaymentInput, options?: RequestInit) => Promise<DebtPaymentResult>;
export declare const getCreateDebtPaymentMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createDebtPayment>>, TError, {
        id: string;
        data: BodyType<DebtPaymentInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createDebtPayment>>, TError, {
    id: string;
    data: BodyType<DebtPaymentInput>;
}, TContext>;
export type CreateDebtPaymentMutationResult = NonNullable<Awaited<ReturnType<typeof createDebtPayment>>>;
export type CreateDebtPaymentMutationBody = BodyType<DebtPaymentInput>;
export type CreateDebtPaymentMutationError = ErrorType<unknown>;
export declare const useCreateDebtPayment: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createDebtPayment>>, TError, {
        id: string;
        data: BodyType<DebtPaymentInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createDebtPayment>>, TError, {
    id: string;
    data: BodyType<DebtPaymentInput>;
}, TContext>;
export declare const getGetAvalancheSettingsUrl: () => string;
export declare const getAvalancheSettings: (options?: RequestInit) => Promise<AvalancheSettings>;
export declare const getGetAvalancheSettingsQueryKey: () => readonly ["/api/avalanche/settings"];
export declare const getGetAvalancheSettingsQueryOptions: <TData = Awaited<ReturnType<typeof getAvalancheSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAvalancheSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAvalancheSettings>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAvalancheSettingsQueryResult = NonNullable<Awaited<ReturnType<typeof getAvalancheSettings>>>;
export type GetAvalancheSettingsQueryError = ErrorType<unknown>;
export declare function useGetAvalancheSettings<TData = Awaited<ReturnType<typeof getAvalancheSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAvalancheSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getUpdateAvalancheSettingsUrl: () => string;
export declare const updateAvalancheSettings: (avalancheSettingsInput: AvalancheSettingsInput, options?: RequestInit) => Promise<AvalancheSettings>;
export declare const getUpdateAvalancheSettingsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateAvalancheSettings>>, TError, {
        data: BodyType<AvalancheSettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateAvalancheSettings>>, TError, {
    data: BodyType<AvalancheSettingsInput>;
}, TContext>;
export type UpdateAvalancheSettingsMutationResult = NonNullable<Awaited<ReturnType<typeof updateAvalancheSettings>>>;
export type UpdateAvalancheSettingsMutationBody = BodyType<AvalancheSettingsInput>;
export type UpdateAvalancheSettingsMutationError = ErrorType<unknown>;
export declare const useUpdateAvalancheSettings: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateAvalancheSettings>>, TError, {
        data: BodyType<AvalancheSettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateAvalancheSettings>>, TError, {
    data: BodyType<AvalancheSettingsInput>;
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
export declare const getUpdateDebtUrl: (id: string) => string;
export declare const updateDebt: (id: string, debtInput: DebtInput, options?: RequestInit) => Promise<Debt>;
export declare const getUpdateDebtMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateDebt>>, TError, {
        id: string;
        data: BodyType<DebtInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateDebt>>, TError, {
    id: string;
    data: BodyType<DebtInput>;
}, TContext>;
export type UpdateDebtMutationResult = NonNullable<Awaited<ReturnType<typeof updateDebt>>>;
export type UpdateDebtMutationBody = BodyType<DebtInput>;
export type UpdateDebtMutationError = ErrorType<unknown>;
export declare const useUpdateDebt: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateDebt>>, TError, {
        id: string;
        data: BodyType<DebtInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateDebt>>, TError, {
    id: string;
    data: BodyType<DebtInput>;
}, TContext>;
export declare const getDeleteDebtUrl: (id: string) => string;
export declare const deleteDebt: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteDebtMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteDebt>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteDebt>>, TError, {
    id: string;
}, TContext>;
export type DeleteDebtMutationResult = NonNullable<Awaited<ReturnType<typeof deleteDebt>>>;
export type DeleteDebtMutationError = ErrorType<unknown>;
export declare const useDeleteDebt: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteDebt>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteDebt>>, TError, {
    id: string;
}, TContext>;
export declare const getListRecurringItemsUrl: () => string;
export declare const listRecurringItems: (options?: RequestInit) => Promise<RecurringItem[]>;
export declare const getListRecurringItemsQueryKey: () => readonly ["/api/recurring-items"];
export declare const getListRecurringItemsQueryOptions: <TData = Awaited<ReturnType<typeof listRecurringItems>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listRecurringItems>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listRecurringItems>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListRecurringItemsQueryResult = NonNullable<Awaited<ReturnType<typeof listRecurringItems>>>;
export type ListRecurringItemsQueryError = ErrorType<unknown>;
export declare function useListRecurringItems<TData = Awaited<ReturnType<typeof listRecurringItems>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listRecurringItems>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getCreateRecurringItemUrl: () => string;
export declare const createRecurringItem: (recurringItemInput: RecurringItemInput, options?: RequestInit) => Promise<RecurringItem>;
export declare const getCreateRecurringItemMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createRecurringItem>>, TError, {
        data: BodyType<RecurringItemInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createRecurringItem>>, TError, {
    data: BodyType<RecurringItemInput>;
}, TContext>;
export type CreateRecurringItemMutationResult = NonNullable<Awaited<ReturnType<typeof createRecurringItem>>>;
export type CreateRecurringItemMutationBody = BodyType<RecurringItemInput>;
export type CreateRecurringItemMutationError = ErrorType<unknown>;
export declare const useCreateRecurringItem: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createRecurringItem>>, TError, {
        data: BodyType<RecurringItemInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createRecurringItem>>, TError, {
    data: BodyType<RecurringItemInput>;
}, TContext>;
export declare const getUpdateRecurringItemUrl: (id: string) => string;
export declare const updateRecurringItem: (id: string, recurringItemInput: RecurringItemInput, options?: RequestInit) => Promise<UpdateRecurringItemResponse>;
export declare const getUpdateRecurringItemMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateRecurringItem>>, TError, {
        id: string;
        data: BodyType<RecurringItemInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateRecurringItem>>, TError, {
    id: string;
    data: BodyType<RecurringItemInput>;
}, TContext>;
export type UpdateRecurringItemMutationResult = NonNullable<Awaited<ReturnType<typeof updateRecurringItem>>>;
export type UpdateRecurringItemMutationBody = BodyType<RecurringItemInput>;
export type UpdateRecurringItemMutationError = ErrorType<unknown>;
export declare const useUpdateRecurringItem: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateRecurringItem>>, TError, {
        id: string;
        data: BodyType<RecurringItemInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateRecurringItem>>, TError, {
    id: string;
    data: BodyType<RecurringItemInput>;
}, TContext>;
export declare const getDeleteRecurringItemUrl: (id: string) => string;
export declare const deleteRecurringItem: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteRecurringItemMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteRecurringItem>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteRecurringItem>>, TError, {
    id: string;
}, TContext>;
export type DeleteRecurringItemMutationResult = NonNullable<Awaited<ReturnType<typeof deleteRecurringItem>>>;
export type DeleteRecurringItemMutationError = ErrorType<unknown>;
export declare const useDeleteRecurringItem: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteRecurringItem>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteRecurringItem>>, TError, {
    id: string;
}, TContext>;
/**
 * (WSPLIT) The household's stored split of the weekly everyday item's amount. `valid` is true only when the lines add up exactly to the item's current amount (and there is at least one, each above zero, each category once); an invalid split is reported as stored but the budget month ignores it. With no weekly everyday item, `weeklyItemId` and `weeklyAmount` are null.
 * @summary How the weekly everyday amount is split across expense categories
 */
export declare const getGetWeeklySplitUrl: () => string;
export declare const getWeeklySplit: (options?: RequestInit) => Promise<WeeklySplit>;
export declare const getGetWeeklySplitQueryKey: () => readonly ["/api/budget/weekly-split"];
export declare const getGetWeeklySplitQueryOptions: <TData = Awaited<ReturnType<typeof getWeeklySplit>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWeeklySplit>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWeeklySplit>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWeeklySplitQueryResult = NonNullable<Awaited<ReturnType<typeof getWeeklySplit>>>;
export type GetWeeklySplitQueryError = ErrorType<unknown>;
/**
 * @summary How the weekly everyday amount is split across expense categories
 */
export declare function useGetWeeklySplit<TData = Awaited<ReturnType<typeof getWeeklySplit>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWeeklySplit>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (WSPLIT) Replaces the household's lines in one transaction. The lines must add up exactly to the weekly everyday item's amount, each above zero, each category once, each an expense category of this household. Refused with 400 and a `code` (`no_weekly_item`, `invalid_split`, `not_expense_category`, `item_not_splittable`) otherwise; nothing is written.
 * @summary Replace the weekly split (household owner only); an empty list clears it
 */
export declare const getSetWeeklySplitUrl: () => string;
export declare const setWeeklySplit: (weeklySplitBody: WeeklySplitBody, options?: RequestInit) => Promise<WeeklySplit>;
export declare const getSetWeeklySplitMutationOptions: <TError = ErrorType<WeeklySplitRefusal | void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setWeeklySplit>>, TError, {
        data: BodyType<WeeklySplitBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof setWeeklySplit>>, TError, {
    data: BodyType<WeeklySplitBody>;
}, TContext>;
export type SetWeeklySplitMutationResult = NonNullable<Awaited<ReturnType<typeof setWeeklySplit>>>;
export type SetWeeklySplitMutationBody = BodyType<WeeklySplitBody>;
export type SetWeeklySplitMutationError = ErrorType<WeeklySplitRefusal | void>;
/**
 * @summary Replace the weekly split (household owner only); an empty list clears it
 */
export declare const useSetWeeklySplit: <TError = ErrorType<WeeklySplitRefusal | void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setWeeklySplit>>, TError, {
        data: BodyType<WeeklySplitBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof setWeeklySplit>>, TError, {
    data: BodyType<WeeklySplitBody>;
}, TContext>;
export declare const getListCategoriesUrl: () => string;
export declare const listCategories: (options?: RequestInit) => Promise<Category[]>;
export declare const getListCategoriesQueryKey: () => readonly ["/api/budget/categories"];
export declare const getListCategoriesQueryOptions: <TData = Awaited<ReturnType<typeof listCategories>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listCategories>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listCategories>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListCategoriesQueryResult = NonNullable<Awaited<ReturnType<typeof listCategories>>>;
export type ListCategoriesQueryError = ErrorType<unknown>;
export declare function useListCategories<TData = Awaited<ReturnType<typeof listCategories>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listCategories>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getCreateCategoryUrl: () => string;
export declare const createCategory: (categoryInput: CategoryInput, options?: RequestInit) => Promise<Category>;
export declare const getCreateCategoryMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createCategory>>, TError, {
        data: BodyType<CategoryInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createCategory>>, TError, {
    data: BodyType<CategoryInput>;
}, TContext>;
export type CreateCategoryMutationResult = NonNullable<Awaited<ReturnType<typeof createCategory>>>;
export type CreateCategoryMutationBody = BodyType<CategoryInput>;
export type CreateCategoryMutationError = ErrorType<unknown>;
export declare const useCreateCategory: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createCategory>>, TError, {
        data: BodyType<CategoryInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createCategory>>, TError, {
    data: BodyType<CategoryInput>;
}, TContext>;
/**
 * @summary Rename and/or reorder a budget category (My budget envelopes)
 */
export declare const getUpdateCategoryUrl: (id: string) => string;
export declare const updateCategory: (id: string, categoryPatchInput: CategoryPatchInput, options?: RequestInit) => Promise<Category>;
export declare const getUpdateCategoryMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateCategory>>, TError, {
        id: string;
        data: BodyType<CategoryPatchInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateCategory>>, TError, {
    id: string;
    data: BodyType<CategoryPatchInput>;
}, TContext>;
export type UpdateCategoryMutationResult = NonNullable<Awaited<ReturnType<typeof updateCategory>>>;
export type UpdateCategoryMutationBody = BodyType<CategoryPatchInput>;
export type UpdateCategoryMutationError = ErrorType<unknown>;
/**
 * @summary Rename and/or reorder a budget category (My budget envelopes)
 */
export declare const useUpdateCategory: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateCategory>>, TError, {
        id: string;
        data: BodyType<CategoryPatchInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateCategory>>, TError, {
    id: string;
    data: BodyType<CategoryPatchInput>;
}, TContext>;
export declare const getDeleteCategoryUrl: (id: string) => string;
export declare const deleteCategory: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteCategoryMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteCategory>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteCategory>>, TError, {
    id: string;
}, TContext>;
export type DeleteCategoryMutationResult = NonNullable<Awaited<ReturnType<typeof deleteCategory>>>;
export type DeleteCategoryMutationError = ErrorType<unknown>;
export declare const useDeleteCategory: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteCategory>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteCategory>>, TError, {
    id: string;
}, TContext>;
export declare const getGetBudgetMonthUrl: (monthStart: string) => string;
export declare const getBudgetMonth: (monthStart: string, options?: RequestInit) => Promise<BudgetMonthDetail>;
export declare const getGetBudgetMonthQueryKey: (monthStart: string) => readonly [`/api/budget/months/${string}`];
export declare const getGetBudgetMonthQueryOptions: <TData = Awaited<ReturnType<typeof getBudgetMonth>>, TError = ErrorType<unknown>>(monthStart: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBudgetMonth>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBudgetMonth>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBudgetMonthQueryResult = NonNullable<Awaited<ReturnType<typeof getBudgetMonth>>>;
export type GetBudgetMonthQueryError = ErrorType<unknown>;
export declare function useGetBudgetMonth<TData = Awaited<ReturnType<typeof getBudgetMonth>>, TError = ErrorType<unknown>>(monthStart: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBudgetMonth>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Seed default categories and May 2026 budget lines (idempotent)
 */
export declare const getSeedDefaultBudgetUrl: () => string;
export declare const seedDefaultBudget: (options?: RequestInit) => Promise<SeedDefaultBudgetResult>;
export declare const getSeedDefaultBudgetMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof seedDefaultBudget>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof seedDefaultBudget>>, TError, void, TContext>;
export type SeedDefaultBudgetMutationResult = NonNullable<Awaited<ReturnType<typeof seedDefaultBudget>>>;
export type SeedDefaultBudgetMutationError = ErrorType<unknown>;
/**
 * @summary Seed default categories and May 2026 budget lines (idempotent)
 */
export declare const useSeedDefaultBudget: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof seedDefaultBudget>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof seedDefaultBudget>>, TError, void, TContext>;
export declare const getUpsertBudgetLineUrl: () => string;
export declare const upsertBudgetLine: (budgetLineInput: BudgetLineInput, options?: RequestInit) => Promise<BudgetLine>;
export declare const getUpsertBudgetLineMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof upsertBudgetLine>>, TError, {
        data: BodyType<BudgetLineInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof upsertBudgetLine>>, TError, {
    data: BodyType<BudgetLineInput>;
}, TContext>;
export type UpsertBudgetLineMutationResult = NonNullable<Awaited<ReturnType<typeof upsertBudgetLine>>>;
export type UpsertBudgetLineMutationBody = BodyType<BudgetLineInput>;
export type UpsertBudgetLineMutationError = ErrorType<unknown>;
export declare const useUpsertBudgetLine: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof upsertBudgetLine>>, TError, {
        data: BodyType<BudgetLineInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof upsertBudgetLine>>, TError, {
    data: BodyType<BudgetLineInput>;
}, TContext>;
/**
 * @summary Pin (or unpin) every auto-pulled line in a month to its currently
displayed planned amount, so the persisted value is preferred over the
live Bills/Debts derivation. Pinning snapshots the current derived
amounts into budget_lines; unpinning leaves the snapshot in place but
causes the response to fall back to the live derivation again.

 */
export declare const getPinBudgetMonthUrl: (monthStart: string) => string;
export declare const pinBudgetMonth: (monthStart: string, pinBudgetMonthInput: PinBudgetMonthInput, options?: RequestInit) => Promise<PinResult>;
export declare const getPinBudgetMonthMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof pinBudgetMonth>>, TError, {
        monthStart: string;
        data: BodyType<PinBudgetMonthInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof pinBudgetMonth>>, TError, {
    monthStart: string;
    data: BodyType<PinBudgetMonthInput>;
}, TContext>;
export type PinBudgetMonthMutationResult = NonNullable<Awaited<ReturnType<typeof pinBudgetMonth>>>;
export type PinBudgetMonthMutationBody = BodyType<PinBudgetMonthInput>;
export type PinBudgetMonthMutationError = ErrorType<unknown>;
/**
 * @summary Pin (or unpin) every auto-pulled line in a month to its currently
displayed planned amount, so the persisted value is preferred over the
live Bills/Debts derivation. Pinning snapshots the current derived
amounts into budget_lines; unpinning leaves the snapshot in place but
causes the response to fall back to the live derivation again.

 */
export declare const usePinBudgetMonth: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof pinBudgetMonth>>, TError, {
        monthStart: string;
        data: BodyType<PinBudgetMonthInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof pinBudgetMonth>>, TError, {
    monthStart: string;
    data: BodyType<PinBudgetMonthInput>;
}, TContext>;
/**
 * @summary Pin (or unpin) a single auto-pulled budget line for a given month so
the persisted planned amount is preferred over the live derivation.
Pinning snapshots the current derived amount into budget_lines.

 */
export declare const getPinBudgetLineUrl: () => string;
export declare const pinBudgetLine: (pinBudgetLineInput: PinBudgetLineInput, options?: RequestInit) => Promise<PinResult>;
export declare const getPinBudgetLineMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof pinBudgetLine>>, TError, {
        data: BodyType<PinBudgetLineInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof pinBudgetLine>>, TError, {
    data: BodyType<PinBudgetLineInput>;
}, TContext>;
export type PinBudgetLineMutationResult = NonNullable<Awaited<ReturnType<typeof pinBudgetLine>>>;
export type PinBudgetLineMutationBody = BodyType<PinBudgetLineInput>;
export type PinBudgetLineMutationError = ErrorType<unknown>;
/**
 * @summary Pin (or unpin) a single auto-pulled budget line for a given month so
the persisted planned amount is preferred over the live derivation.
Pinning snapshots the current derived amount into budget_lines.

 */
export declare const usePinBudgetLine: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof pinBudgetLine>>, TError, {
        data: BodyType<PinBudgetLineInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof pinBudgetLine>>, TError, {
    data: BodyType<PinBudgetLineInput>;
}, TContext>;
export declare const getListMappingRulesUrl: () => string;
export declare const listMappingRules: (options?: RequestInit) => Promise<MappingRule[]>;
export declare const getListMappingRulesQueryKey: () => readonly ["/api/mapping-rules"];
export declare const getListMappingRulesQueryOptions: <TData = Awaited<ReturnType<typeof listMappingRules>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listMappingRules>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listMappingRules>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListMappingRulesQueryResult = NonNullable<Awaited<ReturnType<typeof listMappingRules>>>;
export type ListMappingRulesQueryError = ErrorType<unknown>;
export declare function useListMappingRules<TData = Awaited<ReturnType<typeof listMappingRules>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listMappingRules>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getCreateMappingRuleUrl: () => string;
export declare const createMappingRule: (mappingRuleInput: MappingRuleInput, options?: RequestInit) => Promise<CreateMappingRuleResponse>;
export declare const getCreateMappingRuleMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createMappingRule>>, TError, {
        data: BodyType<MappingRuleInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createMappingRule>>, TError, {
    data: BodyType<MappingRuleInput>;
}, TContext>;
export type CreateMappingRuleMutationResult = NonNullable<Awaited<ReturnType<typeof createMappingRule>>>;
export type CreateMappingRuleMutationBody = BodyType<MappingRuleInput>;
export type CreateMappingRuleMutationError = ErrorType<unknown>;
export declare const useCreateMappingRule: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createMappingRule>>, TError, {
        data: BodyType<MappingRuleInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createMappingRule>>, TError, {
    data: BodyType<MappingRuleInput>;
}, TContext>;
export declare const getUpdateMappingRuleUrl: (id: string) => string;
export declare const updateMappingRule: (id: string, mappingRuleInput: MappingRuleInput, options?: RequestInit) => Promise<MappingRule>;
export declare const getUpdateMappingRuleMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateMappingRule>>, TError, {
        id: string;
        data: BodyType<MappingRuleInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateMappingRule>>, TError, {
    id: string;
    data: BodyType<MappingRuleInput>;
}, TContext>;
export type UpdateMappingRuleMutationResult = NonNullable<Awaited<ReturnType<typeof updateMappingRule>>>;
export type UpdateMappingRuleMutationBody = BodyType<MappingRuleInput>;
export type UpdateMappingRuleMutationError = ErrorType<unknown>;
export declare const useUpdateMappingRule: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateMappingRule>>, TError, {
        id: string;
        data: BodyType<MappingRuleInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateMappingRule>>, TError, {
    id: string;
    data: BodyType<MappingRuleInput>;
}, TContext>;
export declare const getDeleteMappingRuleUrl: (id: string) => string;
export declare const deleteMappingRule: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteMappingRuleMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteMappingRule>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteMappingRule>>, TError, {
    id: string;
}, TContext>;
export type DeleteMappingRuleMutationResult = NonNullable<Awaited<ReturnType<typeof deleteMappingRule>>>;
export type DeleteMappingRuleMutationError = ErrorType<unknown>;
export declare const useDeleteMappingRule: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteMappingRule>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteMappingRule>>, TError, {
    id: string;
}, TContext>;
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
 * Replace the priority of every rule whose id appears in `orderedIds`.
The first id is treated as the highest-priority rule. The server
rewrites priorities to a contiguous descending sequence so subsequent
single-rule edits and the auto-learn flow have plenty of headroom on
either side. Returns the full updated rule list (priority-sorted,
same shape as GET /mapping-rules).

 */
export declare const getReorderMappingRulesUrl: () => string;
export declare const reorderMappingRules: (reorderMappingRulesInput: ReorderMappingRulesInput, options?: RequestInit) => Promise<MappingRule[]>;
export declare const getReorderMappingRulesMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof reorderMappingRules>>, TError, {
        data: BodyType<ReorderMappingRulesInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof reorderMappingRules>>, TError, {
    data: BodyType<ReorderMappingRulesInput>;
}, TContext>;
export type ReorderMappingRulesMutationResult = NonNullable<Awaited<ReturnType<typeof reorderMappingRules>>>;
export type ReorderMappingRulesMutationBody = BodyType<ReorderMappingRulesInput>;
export type ReorderMappingRulesMutationError = ErrorType<unknown>;
export declare const useReorderMappingRules: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof reorderMappingRules>>, TError, {
        data: BodyType<ReorderMappingRulesInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof reorderMappingRules>>, TError, {
    data: BodyType<ReorderMappingRulesInput>;
}, TContext>;
/**
 * Preview which of the user's mapping rules would match the given
description, in priority order. The first entry (if any) is the rule
the auto-categorize flow would actually pick.

 */
export declare const getTestMappingRulesUrl: () => string;
export declare const testMappingRules: (testMappingRulesInput: TestMappingRulesInput, options?: RequestInit) => Promise<TestMappingRulesResult>;
export declare const getTestMappingRulesMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof testMappingRules>>, TError, {
        data: BodyType<TestMappingRulesInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof testMappingRules>>, TError, {
    data: BodyType<TestMappingRulesInput>;
}, TContext>;
export type TestMappingRulesMutationResult = NonNullable<Awaited<ReturnType<typeof testMappingRules>>>;
export type TestMappingRulesMutationBody = BodyType<TestMappingRulesInput>;
export type TestMappingRulesMutationError = ErrorType<unknown>;
export declare const useTestMappingRules: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof testMappingRules>>, TError, {
        data: BodyType<TestMappingRulesInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof testMappingRules>>, TError, {
    data: BodyType<TestMappingRulesInput>;
}, TContext>;
/**
 * Preview how many existing transactions would be affected if the given
mapping rule's `categoryId` were changed to `toCategoryId`. Returns the
same `{ candidateCount, sampleTransactions }` shape that PATCH
/transactions/:id reports for repointed rules, so the Mapping Rules edit
UI can surface "N past transactions will move into <new category>" and
a "Show matches" preview before the user saves the edit.

Read-only — the rule is not modified and no transactions are touched.

 */
export declare const getPreviewMappingRuleRecategorizeUrl: (id: string) => string;
export declare const previewMappingRuleRecategorize: (id: string, mappingRuleRecategorizePreviewInput: MappingRuleRecategorizePreviewInput, options?: RequestInit) => Promise<MappingRuleRecategorizePreview>;
export declare const getPreviewMappingRuleRecategorizeMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof previewMappingRuleRecategorize>>, TError, {
        id: string;
        data: BodyType<MappingRuleRecategorizePreviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof previewMappingRuleRecategorize>>, TError, {
    id: string;
    data: BodyType<MappingRuleRecategorizePreviewInput>;
}, TContext>;
export type PreviewMappingRuleRecategorizeMutationResult = NonNullable<Awaited<ReturnType<typeof previewMappingRuleRecategorize>>>;
export type PreviewMappingRuleRecategorizeMutationBody = BodyType<MappingRuleRecategorizePreviewInput>;
export type PreviewMappingRuleRecategorizeMutationError = ErrorType<void>;
export declare const usePreviewMappingRuleRecategorize: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof previewMappingRuleRecategorize>>, TError, {
        id: string;
        data: BodyType<MappingRuleRecategorizePreviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof previewMappingRuleRecategorize>>, TError, {
    id: string;
    data: BodyType<MappingRuleRecategorizePreviewInput>;
}, TContext>;
/**
 * Read-only preview of the bulk-recategorize that *would* happen if the
Mapping Rules "Add New Rule" form created a rule with the given
`{ pattern, matchType, toCategoryId }` and then chained
POST /transactions/recategorize-by-pattern against the older
*uncategorized* rows it would match. Lets the Add form surface the
same "N past transactions will move into <new category>" inline banner
+ "Show matches" affordance the edit flow already shows, before the
user clicks Add.

`fromCategoryId` is implicitly `null` (uncategorized rows only) since
no rule exists yet to scope by — mirrors how the post-create
`ruleAction` toast already counts candidates for brand-new rules.

Read-only — no rule is created and no transactions are touched.

 */
export declare const getPreviewMappingRuleRecategorizeByPatternUrl: () => string;
export declare const previewMappingRuleRecategorizeByPattern: (mappingRulePatternRecategorizePreviewInput: MappingRulePatternRecategorizePreviewInput, options?: RequestInit) => Promise<MappingRulePatternRecategorizePreview>;
export declare const getPreviewMappingRuleRecategorizeByPatternMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof previewMappingRuleRecategorizeByPattern>>, TError, {
        data: BodyType<MappingRulePatternRecategorizePreviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof previewMappingRuleRecategorizeByPattern>>, TError, {
    data: BodyType<MappingRulePatternRecategorizePreviewInput>;
}, TContext>;
export type PreviewMappingRuleRecategorizeByPatternMutationResult = NonNullable<Awaited<ReturnType<typeof previewMappingRuleRecategorizeByPattern>>>;
export type PreviewMappingRuleRecategorizeByPatternMutationBody = BodyType<MappingRulePatternRecategorizePreviewInput>;
export type PreviewMappingRuleRecategorizeByPatternMutationError = ErrorType<unknown>;
export declare const usePreviewMappingRuleRecategorizeByPattern: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof previewMappingRuleRecategorizeByPattern>>, TError, {
        data: BodyType<MappingRulePatternRecategorizePreviewInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof previewMappingRuleRecategorizeByPattern>>, TError, {
    data: BodyType<MappingRulePatternRecategorizePreviewInput>;
}, TContext>;
export declare const getGetSettingsUrl: () => string;
export declare const getSettings: (options?: RequestInit) => Promise<Settings>;
export declare const getGetSettingsQueryKey: () => readonly ["/api/settings"];
export declare const getGetSettingsQueryOptions: <TData = Awaited<ReturnType<typeof getSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getSettings>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetSettingsQueryResult = NonNullable<Awaited<ReturnType<typeof getSettings>>>;
export type GetSettingsQueryError = ErrorType<unknown>;
export declare function useGetSettings<TData = Awaited<ReturnType<typeof getSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getUpdateSettingsUrl: () => string;
export declare const updateSettings: (settingsInput: SettingsInput, options?: RequestInit) => Promise<Settings>;
export declare const getUpdateSettingsMutationOptions: <TError = ErrorType<PlanUnsafe>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateSettings>>, TError, {
        data: BodyType<SettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateSettings>>, TError, {
    data: BodyType<SettingsInput>;
}, TContext>;
export type UpdateSettingsMutationResult = NonNullable<Awaited<ReturnType<typeof updateSettings>>>;
export type UpdateSettingsMutationBody = BodyType<SettingsInput>;
export type UpdateSettingsMutationError = ErrorType<PlanUnsafe>;
export declare const useUpdateSettings: <TError = ErrorType<PlanUnsafe>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateSettings>>, TError, {
        data: BodyType<SettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateSettings>>, TError, {
    data: BodyType<SettingsInput>;
}, TContext>;
export declare const getGetForecastUrl: (params?: GetForecastParams) => string;
export declare const getForecast: (params?: GetForecastParams, options?: RequestInit) => Promise<ForecastBundle>;
export declare const getGetForecastQueryKey: (params?: GetForecastParams) => readonly ["/api/forecast", ...GetForecastParams[]];
export declare const getGetForecastQueryOptions: <TData = Awaited<ReturnType<typeof getForecast>>, TError = ErrorType<unknown>>(params?: GetForecastParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecast>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getForecast>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetForecastQueryResult = NonNullable<Awaited<ReturnType<typeof getForecast>>>;
export type GetForecastQueryError = ErrorType<unknown>;
export declare function useGetForecast<TData = Awaited<ReturnType<typeof getForecast>>, TError = ErrorType<unknown>>(params?: GetForecastParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecast>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getGetForecastSettingsUrl: () => string;
export declare const getForecastSettings: (options?: RequestInit) => Promise<ForecastSettings>;
export declare const getGetForecastSettingsQueryKey: () => readonly ["/api/forecast/settings"];
export declare const getGetForecastSettingsQueryOptions: <TData = Awaited<ReturnType<typeof getForecastSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getForecastSettings>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetForecastSettingsQueryResult = NonNullable<Awaited<ReturnType<typeof getForecastSettings>>>;
export type GetForecastSettingsQueryError = ErrorType<unknown>;
export declare function useGetForecastSettings<TData = Awaited<ReturnType<typeof getForecastSettings>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastSettings>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getUpdateForecastSettingsUrl: () => string;
export declare const updateForecastSettings: (forecastSettingsInput: ForecastSettingsInput, options?: RequestInit) => Promise<ForecastSettings>;
export declare const getUpdateForecastSettingsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateForecastSettings>>, TError, {
        data: BodyType<ForecastSettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateForecastSettings>>, TError, {
    data: BodyType<ForecastSettingsInput>;
}, TContext>;
export type UpdateForecastSettingsMutationResult = NonNullable<Awaited<ReturnType<typeof updateForecastSettings>>>;
export type UpdateForecastSettingsMutationBody = BodyType<ForecastSettingsInput>;
export type UpdateForecastSettingsMutationError = ErrorType<unknown>;
export declare const useUpdateForecastSettings: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateForecastSettings>>, TError, {
        data: BodyType<ForecastSettingsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateForecastSettings>>, TError, {
    data: BodyType<ForecastSettingsInput>;
}, TContext>;
export declare const getUpsertForecastResolutionUrl: () => string;
export declare const upsertForecastResolution: (forecastResolutionInput: ForecastResolutionInput, options?: RequestInit) => Promise<ForecastResolution>;
export declare const getUpsertForecastResolutionMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof upsertForecastResolution>>, TError, {
        data: BodyType<ForecastResolutionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof upsertForecastResolution>>, TError, {
    data: BodyType<ForecastResolutionInput>;
}, TContext>;
export type UpsertForecastResolutionMutationResult = NonNullable<Awaited<ReturnType<typeof upsertForecastResolution>>>;
export type UpsertForecastResolutionMutationBody = BodyType<ForecastResolutionInput>;
export type UpsertForecastResolutionMutationError = ErrorType<unknown>;
export declare const useUpsertForecastResolution: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof upsertForecastResolution>>, TError, {
        data: BodyType<ForecastResolutionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof upsertForecastResolution>>, TError, {
    data: BodyType<ForecastResolutionInput>;
}, TContext>;
export declare const getDeleteForecastResolutionUrl: (id: string) => string;
export declare const deleteForecastResolution: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteForecastResolutionMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteForecastResolution>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteForecastResolution>>, TError, {
    id: string;
}, TContext>;
export type DeleteForecastResolutionMutationResult = NonNullable<Awaited<ReturnType<typeof deleteForecastResolution>>>;
export type DeleteForecastResolutionMutationError = ErrorType<unknown>;
export declare const useDeleteForecastResolution: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteForecastResolution>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteForecastResolution>>, TError, {
    id: string;
}, TContext>;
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
export declare const getSetForecastBankSnapshotUrl: () => string;
export declare const setForecastBankSnapshot: (setBankSnapshotInput: SetBankSnapshotInput, options?: RequestInit) => Promise<BankSnapshot>;
export declare const getSetForecastBankSnapshotMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setForecastBankSnapshot>>, TError, {
        data: BodyType<SetBankSnapshotInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof setForecastBankSnapshot>>, TError, {
    data: BodyType<SetBankSnapshotInput>;
}, TContext>;
export type SetForecastBankSnapshotMutationResult = NonNullable<Awaited<ReturnType<typeof setForecastBankSnapshot>>>;
export type SetForecastBankSnapshotMutationBody = BodyType<SetBankSnapshotInput>;
export type SetForecastBankSnapshotMutationError = ErrorType<unknown>;
export declare const useSetForecastBankSnapshot: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setForecastBankSnapshot>>, TError, {
        data: BodyType<SetBankSnapshotInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof setForecastBankSnapshot>>, TError, {
    data: BodyType<SetBankSnapshotInput>;
}, TContext>;
export declare const getDedupeTransactionsUrl: () => string;
export declare const dedupeTransactions: (options?: RequestInit) => Promise<DedupeTransactionsReport>;
export declare const getDedupeTransactionsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof dedupeTransactions>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof dedupeTransactions>>, TError, void, TContext>;
export type DedupeTransactionsMutationResult = NonNullable<Awaited<ReturnType<typeof dedupeTransactions>>>;
export type DedupeTransactionsMutationError = ErrorType<unknown>;
export declare const useDedupeTransactions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof dedupeTransactions>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof dedupeTransactions>>, TError, void, TContext>;
export declare const getGetDuplicateTransactionCountUrl: () => string;
export declare const getDuplicateTransactionCount: (options?: RequestInit) => Promise<DuplicateTransactionCount>;
export declare const getGetDuplicateTransactionCountQueryKey: () => readonly ["/api/forecast/duplicate-transaction-count"];
export declare const getGetDuplicateTransactionCountQueryOptions: <TData = Awaited<ReturnType<typeof getDuplicateTransactionCount>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getDuplicateTransactionCount>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getDuplicateTransactionCount>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetDuplicateTransactionCountQueryResult = NonNullable<Awaited<ReturnType<typeof getDuplicateTransactionCount>>>;
export type GetDuplicateTransactionCountQueryError = ErrorType<unknown>;
export declare function useGetDuplicateTransactionCount<TData = Awaited<ReturnType<typeof getDuplicateTransactionCount>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getDuplicateTransactionCount>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getRefreshForecastBankUrl: () => string;
export declare const refreshForecastBank: (refreshBankInput?: RefreshBankInput, options?: RequestInit) => Promise<BankSnapshot>;
export declare const getRefreshForecastBankMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof refreshForecastBank>>, TError, {
        data: BodyType<RefreshBankInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof refreshForecastBank>>, TError, {
    data: BodyType<RefreshBankInput>;
}, TContext>;
export type RefreshForecastBankMutationResult = NonNullable<Awaited<ReturnType<typeof refreshForecastBank>>>;
export type RefreshForecastBankMutationBody = BodyType<RefreshBankInput>;
export type RefreshForecastBankMutationError = ErrorType<unknown>;
export declare const useRefreshForecastBank: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof refreshForecastBank>>, TError, {
        data: BodyType<RefreshBankInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof refreshForecastBank>>, TError, {
    data: BodyType<RefreshBankInput>;
}, TContext>;
/**
 * (BANK-AUTO) computeReviewCount() — the same number as GET /banking/needs-you .count and the spine's reviewCount: bank rows this household month still waiting for a match, plus charges only the categorization queue holds (a charge on both counts once). Before BANK-AUTO it counted the match rows only.
 * @summary The Review badge's count without the full forecast bundle
 */
export declare const getGetForecastReviewCountUrl: () => string;
export declare const getForecastReviewCount: (options?: RequestInit) => Promise<BadgeCount>;
export declare const getGetForecastReviewCountQueryKey: () => readonly ["/api/forecast/review-count"];
export declare const getGetForecastReviewCountQueryOptions: <TData = Awaited<ReturnType<typeof getForecastReviewCount>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastReviewCount>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getForecastReviewCount>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetForecastReviewCountQueryResult = NonNullable<Awaited<ReturnType<typeof getForecastReviewCount>>>;
export type GetForecastReviewCountQueryError = ErrorType<unknown>;
/**
 * @summary The Review badge's count without the full forecast bundle
 */
export declare function useGetForecastReviewCount<TData = Awaited<ReturnType<typeof getForecastReviewCount>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastReviewCount>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getGetForecastCashSignalUrl: (params?: GetForecastCashSignalParams) => string;
export declare const getForecastCashSignal: (params?: GetForecastCashSignalParams, options?: RequestInit) => Promise<CashSignal>;
export declare const getGetForecastCashSignalQueryKey: (params?: GetForecastCashSignalParams) => readonly ["/api/forecast/cash-signal", ...GetForecastCashSignalParams[]];
export declare const getGetForecastCashSignalQueryOptions: <TData = Awaited<ReturnType<typeof getForecastCashSignal>>, TError = ErrorType<unknown>>(params?: GetForecastCashSignalParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastCashSignal>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getForecastCashSignal>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetForecastCashSignalQueryResult = NonNullable<Awaited<ReturnType<typeof getForecastCashSignal>>>;
export type GetForecastCashSignalQueryError = ErrorType<unknown>;
export declare function useGetForecastCashSignal<TData = Awaited<ReturnType<typeof getForecastCashSignal>>, TError = ErrorType<unknown>>(params?: GetForecastCashSignalParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastCashSignal>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Diagnostic: why the bank balance reads what it reads. Shows the anchor, which Plaid account it resolves to and how, whether the next Sync will re-read it (and if not, why not), and the ledger rows stacked on top. Read-only and free — no Plaid call, no writes. Exists because diagnosing a wrong balance used to require production credentials, which turned a money bug into a guessing game.
 */
export declare const getGetForecastBankBalanceExplainUrl: () => string;
export declare const getForecastBankBalanceExplain: (options?: RequestInit) => Promise<BankBalanceExplain>;
export declare const getGetForecastBankBalanceExplainQueryKey: () => readonly ["/api/forecast/bank-balance-explain"];
export declare const getGetForecastBankBalanceExplainQueryOptions: <TData = Awaited<ReturnType<typeof getForecastBankBalanceExplain>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastBankBalanceExplain>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getForecastBankBalanceExplain>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetForecastBankBalanceExplainQueryResult = NonNullable<Awaited<ReturnType<typeof getForecastBankBalanceExplain>>>;
export type GetForecastBankBalanceExplainQueryError = ErrorType<unknown>;
export declare function useGetForecastBankBalanceExplain<TData = Awaited<ReturnType<typeof getForecastBankBalanceExplain>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastBankBalanceExplain>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Returns a deterministic schedule of avalanche extra payments
across the next ~12 months (one per safe paycheck-to-paycheck
window). Every date and amount is computed server-side in code.

 * @summary Deterministic multi-date avalanche extra-payment schedule
 */
export declare const getGetForecastAvalancheScheduleUrl: () => string;
export declare const getForecastAvalancheSchedule: (options?: RequestInit) => Promise<AvalancheSchedule>;
export declare const getGetForecastAvalancheScheduleQueryKey: () => readonly ["/api/forecast/avalanche-schedule"];
export declare const getGetForecastAvalancheScheduleQueryOptions: <TData = Awaited<ReturnType<typeof getForecastAvalancheSchedule>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastAvalancheSchedule>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getForecastAvalancheSchedule>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetForecastAvalancheScheduleQueryResult = NonNullable<Awaited<ReturnType<typeof getForecastAvalancheSchedule>>>;
export type GetForecastAvalancheScheduleQueryError = ErrorType<unknown>;
/**
 * @summary Deterministic multi-date avalanche extra-payment schedule
 */
export declare function useGetForecastAvalancheSchedule<TData = Awaited<ReturnType<typeof getForecastAvalancheSchedule>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getForecastAvalancheSchedule>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Returns deterministic Spending facts (real spend, excluded buckets,
uncategorized backlog, by-category, by-merchant, daily, day-of-week,
monthly trends, reimbursable) for the Reports Spending tab. `from`/`to`
are optional (default last 30 days); ranges before the tracking start
are clamped server-side (range.floorApplied = true).

 * @summary Clean merchant-centric Spending facts for the Reports Spending tab
 */
export declare const getGetReportsSpendingFactsUrl: (params?: GetReportsSpendingFactsParams) => string;
export declare const getReportsSpendingFacts: (params?: GetReportsSpendingFactsParams, options?: RequestInit) => Promise<SpendingFacts>;
export declare const getGetReportsSpendingFactsQueryKey: (params?: GetReportsSpendingFactsParams) => readonly ["/api/reports/spending-facts", ...GetReportsSpendingFactsParams[]];
export declare const getGetReportsSpendingFactsQueryOptions: <TData = Awaited<ReturnType<typeof getReportsSpendingFacts>>, TError = ErrorType<unknown>>(params?: GetReportsSpendingFactsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getReportsSpendingFacts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getReportsSpendingFacts>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetReportsSpendingFactsQueryResult = NonNullable<Awaited<ReturnType<typeof getReportsSpendingFacts>>>;
export type GetReportsSpendingFactsQueryError = ErrorType<unknown>;
/**
 * @summary Clean merchant-centric Spending facts for the Reports Spending tab
 */
export declare function useGetReportsSpendingFacts<TData = Awaited<ReturnType<typeof getReportsSpendingFacts>>, TError = ErrorType<unknown>>(params?: GetReportsSpendingFactsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getReportsSpendingFacts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Returns deterministic Behavior facts (days-since-last buckets, no-dining
and coffee-free streaks, fun facts, hourly spending clock, day-of-week
spend, hall of fame) for the Reports Behavior & Fun tab, on top of the
same real-spend definition as Spending. `from`/`to` are optional
(default last 30 days); ranges before the tracking start are clamped
server-side (range.floorApplied = true).

 * @summary Clean personality-driven Behavior facts for the Reports Behavior & Fun tab
 */
export declare const getGetReportsBehaviorFactsUrl: (params?: GetReportsBehaviorFactsParams) => string;
export declare const getReportsBehaviorFacts: (params?: GetReportsBehaviorFactsParams, options?: RequestInit) => Promise<BehaviorFacts>;
export declare const getGetReportsBehaviorFactsQueryKey: (params?: GetReportsBehaviorFactsParams) => readonly ["/api/reports/behavior-facts", ...GetReportsBehaviorFactsParams[]];
export declare const getGetReportsBehaviorFactsQueryOptions: <TData = Awaited<ReturnType<typeof getReportsBehaviorFacts>>, TError = ErrorType<unknown>>(params?: GetReportsBehaviorFactsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getReportsBehaviorFacts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getReportsBehaviorFacts>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetReportsBehaviorFactsQueryResult = NonNullable<Awaited<ReturnType<typeof getReportsBehaviorFacts>>>;
export type GetReportsBehaviorFactsQueryError = ErrorType<unknown>;
/**
 * @summary Clean personality-driven Behavior facts for the Reports Behavior & Fun tab
 */
export declare function useGetReportsBehaviorFacts<TData = Awaited<ReturnType<typeof getReportsBehaviorFacts>>, TError = ErrorType<unknown>>(params?: GetReportsBehaviorFactsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getReportsBehaviorFacts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Returns deterministic, class-aware Budget facts (range, income, bills,
debts, flex with pace/projection/burndown, and a trailing streak board)
for the Reports Budget tab. Every line is classified into
income/debt/bill/flex and judged on its own axis. `monthStart` is
optional (defaults to the current month's first day; normalized to the
first of its month and clamped to the 2026-04-01 floor). `monthsBack`
controls the streak-board window (default 6, clamped 1..12).

 * @summary Clean class-aware Budget facts for the Reports Budget tab
 */
export declare const getGetReportsBudgetFactsUrl: (params?: GetReportsBudgetFactsParams) => string;
export declare const getReportsBudgetFacts: (params?: GetReportsBudgetFactsParams, options?: RequestInit) => Promise<BudgetFacts>;
export declare const getGetReportsBudgetFactsQueryKey: (params?: GetReportsBudgetFactsParams) => readonly ["/api/reports/budget-facts", ...GetReportsBudgetFactsParams[]];
export declare const getGetReportsBudgetFactsQueryOptions: <TData = Awaited<ReturnType<typeof getReportsBudgetFacts>>, TError = ErrorType<unknown>>(params?: GetReportsBudgetFactsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getReportsBudgetFacts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getReportsBudgetFacts>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetReportsBudgetFactsQueryResult = NonNullable<Awaited<ReturnType<typeof getReportsBudgetFacts>>>;
export type GetReportsBudgetFactsQueryError = ErrorType<unknown>;
/**
 * @summary Clean class-aware Budget facts for the Reports Budget tab
 */
export declare function useGetReportsBudgetFacts<TData = Awaited<ReturnType<typeof getReportsBudgetFacts>>, TError = ErrorType<unknown>>(params?: GetReportsBudgetFactsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getReportsBudgetFacts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getCloseForecastMonthUrl: () => string;
export declare const closeForecastMonth: (closeForecastMonthBody: CloseForecastMonthBody, options?: RequestInit) => Promise<ForecastClosedMonth>;
export declare const getCloseForecastMonthMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof closeForecastMonth>>, TError, {
        data: BodyType<CloseForecastMonthBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof closeForecastMonth>>, TError, {
    data: BodyType<CloseForecastMonthBody>;
}, TContext>;
export type CloseForecastMonthMutationResult = NonNullable<Awaited<ReturnType<typeof closeForecastMonth>>>;
export type CloseForecastMonthMutationBody = BodyType<CloseForecastMonthBody>;
export type CloseForecastMonthMutationError = ErrorType<unknown>;
export declare const useCloseForecastMonth: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof closeForecastMonth>>, TError, {
        data: BodyType<CloseForecastMonthBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof closeForecastMonth>>, TError, {
    data: BodyType<CloseForecastMonthBody>;
}, TContext>;
export declare const getReopenForecastMonthUrl: (monthKey: string) => string;
export declare const reopenForecastMonth: (monthKey: string, options?: RequestInit) => Promise<void>;
export declare const getReopenForecastMonthMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof reopenForecastMonth>>, TError, {
        monthKey: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof reopenForecastMonth>>, TError, {
    monthKey: string;
}, TContext>;
export type ReopenForecastMonthMutationResult = NonNullable<Awaited<ReturnType<typeof reopenForecastMonth>>>;
export type ReopenForecastMonthMutationError = ErrorType<unknown>;
export declare const useReopenForecastMonth: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof reopenForecastMonth>>, TError, {
        monthKey: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof reopenForecastMonth>>, TError, {
    monthKey: string;
}, TContext>;
export declare const getGetAmexAnchorUrl: () => string;
export declare const getAmexAnchor: (options?: RequestInit) => Promise<AmexAnchor>;
export declare const getGetAmexAnchorQueryKey: () => readonly ["/api/amex/anchor"];
export declare const getGetAmexAnchorQueryOptions: <TData = Awaited<ReturnType<typeof getAmexAnchor>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexAnchor>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAmexAnchor>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAmexAnchorQueryResult = NonNullable<Awaited<ReturnType<typeof getAmexAnchor>>>;
export type GetAmexAnchorQueryError = ErrorType<unknown>;
export declare function useGetAmexAnchor<TData = Awaited<ReturnType<typeof getAmexAnchor>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexAnchor>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getSetAmexAnchorUrl: () => string;
export declare const setAmexAnchor: (amexAnchorInput: AmexAnchorInput, options?: RequestInit) => Promise<AmexAnchor>;
export declare const getSetAmexAnchorMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setAmexAnchor>>, TError, {
        data: BodyType<AmexAnchorInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof setAmexAnchor>>, TError, {
    data: BodyType<AmexAnchorInput>;
}, TContext>;
export type SetAmexAnchorMutationResult = NonNullable<Awaited<ReturnType<typeof setAmexAnchor>>>;
export type SetAmexAnchorMutationBody = BodyType<AmexAnchorInput>;
export type SetAmexAnchorMutationError = ErrorType<unknown>;
export declare const useSetAmexAnchor: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof setAmexAnchor>>, TError, {
        data: BodyType<AmexAnchorInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof setAmexAnchor>>, TError, {
    data: BodyType<AmexAnchorInput>;
}, TContext>;
export declare const getDeleteAmexAnchorUrl: () => string;
export declare const deleteAmexAnchor: (options?: RequestInit) => Promise<DeleteAmexAnchor200>;
export declare const getDeleteAmexAnchorMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteAmexAnchor>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteAmexAnchor>>, TError, void, TContext>;
export type DeleteAmexAnchorMutationResult = NonNullable<Awaited<ReturnType<typeof deleteAmexAnchor>>>;
export type DeleteAmexAnchorMutationError = ErrorType<unknown>;
export declare const useDeleteAmexAnchor: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteAmexAnchor>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteAmexAnchor>>, TError, void, TContext>;
/**
 * @summary Per-card weekly charges to pay (Blue/Silver/Gold) for one week.
 */
export declare const getGetAmexWeeklyPayoffUrl: (params?: GetAmexWeeklyPayoffParams) => string;
export declare const getAmexWeeklyPayoff: (params?: GetAmexWeeklyPayoffParams, options?: RequestInit) => Promise<AmexWeeklyPayoff>;
export declare const getGetAmexWeeklyPayoffQueryKey: (params?: GetAmexWeeklyPayoffParams) => readonly ["/api/amex/weekly-payoff", ...GetAmexWeeklyPayoffParams[]];
export declare const getGetAmexWeeklyPayoffQueryOptions: <TData = Awaited<ReturnType<typeof getAmexWeeklyPayoff>>, TError = ErrorType<unknown>>(params?: GetAmexWeeklyPayoffParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexWeeklyPayoff>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAmexWeeklyPayoff>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAmexWeeklyPayoffQueryResult = NonNullable<Awaited<ReturnType<typeof getAmexWeeklyPayoff>>>;
export type GetAmexWeeklyPayoffQueryError = ErrorType<unknown>;
/**
 * @summary Per-card weekly charges to pay (Blue/Silver/Gold) for one week.
 */
export declare function useGetAmexWeeklyPayoff<TData = Awaited<ReturnType<typeof getAmexWeeklyPayoff>>, TError = ErrorType<unknown>>(params?: GetAmexWeeklyPayoffParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAmexWeeklyPayoff>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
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
 * (S5) One Amex card (`accountId` = its Plaid account_id) or every Amex card ("all", debt-linked cards included) over [from, to] (household America/Chicago days). `owed` is GET /amex/anchor's own answer (with ?accountId= for one card; the combined anchor for "all") — null when unknown, never 0. Every row on the card(s) dated in the period is in exactly one bucket (`classifyCardCredit`, the rule the weekly payoff bills with): purchases (filed or not; reimbursable ones still count and are flagged), otherCharges, refunds, payments, otherCredits, or notMine (rows the owner marked "not mine", which the payoff leaves out). A pending row its posted row replaced is counted once, on the posted row. For a card's billing window, purchases − refunds = that card's `weekCharges` on GET /amex/weekly-payoff. householdContribution is what the card(s) added to the household's allowances — the read GET /money/period-breakdown uses with `account=` (for a week, weeklyPlan = that breakdown's `actual`); it is the household's plan, not the card's. planLink: the card's debt on the payoff plan, or the everyday hook that pays it (its payoff for the period holding `to`), or none. needsAttention lists the purchases still to resolve, each in one group, first wins: marked unplanned · not filed to an allowance · filed with no category. reconciliation puts every purchase in one group (the weekly plan, the monthly allowance, bills, unplanned, reimbursable, not counted, not placed): the groups add up to purchases. Read-only.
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
export declare const getListDashboardBudgetsUrl: (params?: ListDashboardBudgetsParams) => string;
export declare const listDashboardBudgets: (params?: ListDashboardBudgetsParams, options?: RequestInit) => Promise<DashboardBudget[]>;
export declare const getListDashboardBudgetsQueryKey: (params?: ListDashboardBudgetsParams) => readonly ["/api/dashboard-budgets", ...ListDashboardBudgetsParams[]];
export declare const getListDashboardBudgetsQueryOptions: <TData = Awaited<ReturnType<typeof listDashboardBudgets>>, TError = ErrorType<unknown>>(params?: ListDashboardBudgetsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listDashboardBudgets>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listDashboardBudgets>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListDashboardBudgetsQueryResult = NonNullable<Awaited<ReturnType<typeof listDashboardBudgets>>>;
export type ListDashboardBudgetsQueryError = ErrorType<unknown>;
export declare function useListDashboardBudgets<TData = Awaited<ReturnType<typeof listDashboardBudgets>>, TError = ErrorType<unknown>>(params?: ListDashboardBudgetsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listDashboardBudgets>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getUpsertDashboardBudgetUrl: () => string;
export declare const upsertDashboardBudget: (dashboardBudgetInput: DashboardBudgetInput, options?: RequestInit) => Promise<DashboardBudget>;
export declare const getUpsertDashboardBudgetMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof upsertDashboardBudget>>, TError, {
        data: BodyType<DashboardBudgetInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof upsertDashboardBudget>>, TError, {
    data: BodyType<DashboardBudgetInput>;
}, TContext>;
export type UpsertDashboardBudgetMutationResult = NonNullable<Awaited<ReturnType<typeof upsertDashboardBudget>>>;
export type UpsertDashboardBudgetMutationBody = BodyType<DashboardBudgetInput>;
export type UpsertDashboardBudgetMutationError = ErrorType<unknown>;
export declare const useUpsertDashboardBudget: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof upsertDashboardBudget>>, TError, {
        data: BodyType<DashboardBudgetInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof upsertDashboardBudget>>, TError, {
    data: BodyType<DashboardBudgetInput>;
}, TContext>;
export declare const getDeleteDashboardBudgetUrl: (params: DeleteDashboardBudgetParams) => string;
export declare const deleteDashboardBudget: (params: DeleteDashboardBudgetParams, options?: RequestInit) => Promise<void>;
export declare const getDeleteDashboardBudgetMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteDashboardBudget>>, TError, {
        params: DeleteDashboardBudgetParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteDashboardBudget>>, TError, {
    params: DeleteDashboardBudgetParams;
}, TContext>;
export type DeleteDashboardBudgetMutationResult = NonNullable<Awaited<ReturnType<typeof deleteDashboardBudget>>>;
export type DeleteDashboardBudgetMutationError = ErrorType<unknown>;
export declare const useDeleteDashboardBudget: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteDashboardBudget>>, TError, {
        params: DeleteDashboardBudgetParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteDashboardBudget>>, TError, {
    params: DeleteDashboardBudgetParams;
}, TContext>;
export declare const getListWeeklySettlementsUrl: (params?: ListWeeklySettlementsParams) => string;
export declare const listWeeklySettlements: (params?: ListWeeklySettlementsParams, options?: RequestInit) => Promise<WeeklySettlement[]>;
export declare const getListWeeklySettlementsQueryKey: (params?: ListWeeklySettlementsParams) => readonly ["/api/weekly-settlements", ...ListWeeklySettlementsParams[]];
export declare const getListWeeklySettlementsQueryOptions: <TData = Awaited<ReturnType<typeof listWeeklySettlements>>, TError = ErrorType<unknown>>(params?: ListWeeklySettlementsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listWeeklySettlements>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listWeeklySettlements>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListWeeklySettlementsQueryResult = NonNullable<Awaited<ReturnType<typeof listWeeklySettlements>>>;
export type ListWeeklySettlementsQueryError = ErrorType<unknown>;
export declare function useListWeeklySettlements<TData = Awaited<ReturnType<typeof listWeeklySettlements>>, TError = ErrorType<unknown>>(params?: ListWeeklySettlementsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listWeeklySettlements>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getCloseOutWeekUrl: () => string;
export declare const closeOutWeek: (weeklySettlementInput: WeeklySettlementInput, options?: RequestInit) => Promise<WeeklySettlement>;
export declare const getCloseOutWeekMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof closeOutWeek>>, TError, {
        data: BodyType<WeeklySettlementInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof closeOutWeek>>, TError, {
    data: BodyType<WeeklySettlementInput>;
}, TContext>;
export type CloseOutWeekMutationResult = NonNullable<Awaited<ReturnType<typeof closeOutWeek>>>;
export type CloseOutWeekMutationBody = BodyType<WeeklySettlementInput>;
export type CloseOutWeekMutationError = ErrorType<unknown>;
export declare const useCloseOutWeek: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof closeOutWeek>>, TError, {
        data: BodyType<WeeklySettlementInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof closeOutWeek>>, TError, {
    data: BodyType<WeeklySettlementInput>;
}, TContext>;
export declare const getReopenWeekUrl: (params: ReopenWeekParams) => string;
export declare const reopenWeek: (params: ReopenWeekParams, options?: RequestInit) => Promise<void>;
export declare const getReopenWeekMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof reopenWeek>>, TError, {
        params: ReopenWeekParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof reopenWeek>>, TError, {
    params: ReopenWeekParams;
}, TContext>;
export type ReopenWeekMutationResult = NonNullable<Awaited<ReturnType<typeof reopenWeek>>>;
export type ReopenWeekMutationError = ErrorType<unknown>;
export declare const useReopenWeek: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof reopenWeek>>, TError, {
        params: ReopenWeekParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof reopenWeek>>, TError, {
    params: ReopenWeekParams;
}, TContext>;
export declare const getCreatePlaidLinkTokenUrl: () => string;
export declare const createPlaidLinkToken: (options?: RequestInit) => Promise<PlaidLinkToken>;
export declare const getCreatePlaidLinkTokenMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createPlaidLinkToken>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createPlaidLinkToken>>, TError, void, TContext>;
export type CreatePlaidLinkTokenMutationResult = NonNullable<Awaited<ReturnType<typeof createPlaidLinkToken>>>;
export type CreatePlaidLinkTokenMutationError = ErrorType<unknown>;
export declare const useCreatePlaidLinkToken: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createPlaidLinkToken>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createPlaidLinkToken>>, TError, void, TContext>;
/**
 * @summary Create a Plaid Link token in update mode for an existing item, so the
user can re-authenticate the bank when Plaid reports
ITEM_LOGIN_REQUIRED (or another re-auth code).

 */
export declare const getCreatePlaidUpdateLinkTokenUrl: () => string;
export declare const createPlaidUpdateLinkToken: (plaidUpdateLinkTokenInput: PlaidUpdateLinkTokenInput, options?: RequestInit) => Promise<PlaidLinkToken>;
export declare const getCreatePlaidUpdateLinkTokenMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createPlaidUpdateLinkToken>>, TError, {
        data: BodyType<PlaidUpdateLinkTokenInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createPlaidUpdateLinkToken>>, TError, {
    data: BodyType<PlaidUpdateLinkTokenInput>;
}, TContext>;
export type CreatePlaidUpdateLinkTokenMutationResult = NonNullable<Awaited<ReturnType<typeof createPlaidUpdateLinkToken>>>;
export type CreatePlaidUpdateLinkTokenMutationBody = BodyType<PlaidUpdateLinkTokenInput>;
export type CreatePlaidUpdateLinkTokenMutationError = ErrorType<unknown>;
/**
 * @summary Create a Plaid Link token in update mode for an existing item, so the
user can re-authenticate the bank when Plaid reports
ITEM_LOGIN_REQUIRED (or another re-auth code).

 */
export declare const useCreatePlaidUpdateLinkToken: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createPlaidUpdateLinkToken>>, TError, {
        data: BodyType<PlaidUpdateLinkTokenInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createPlaidUpdateLinkToken>>, TError, {
    data: BodyType<PlaidUpdateLinkTokenInput>;
}, TContext>;
export declare const getExchangePlaidPublicTokenUrl: () => string;
export declare const exchangePlaidPublicToken: (plaidExchangeInput: PlaidExchangeInput, options?: RequestInit) => Promise<PlaidItemDetail>;
export declare const getExchangePlaidPublicTokenMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof exchangePlaidPublicToken>>, TError, {
        data: BodyType<PlaidExchangeInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof exchangePlaidPublicToken>>, TError, {
    data: BodyType<PlaidExchangeInput>;
}, TContext>;
export type ExchangePlaidPublicTokenMutationResult = NonNullable<Awaited<ReturnType<typeof exchangePlaidPublicToken>>>;
export type ExchangePlaidPublicTokenMutationBody = BodyType<PlaidExchangeInput>;
export type ExchangePlaidPublicTokenMutationError = ErrorType<unknown>;
export declare const useExchangePlaidPublicToken: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof exchangePlaidPublicToken>>, TError, {
        data: BodyType<PlaidExchangeInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof exchangePlaidPublicToken>>, TError, {
    data: BodyType<PlaidExchangeInput>;
}, TContext>;
export declare const getListPlaidItemsUrl: () => string;
export declare const listPlaidItems: (options?: RequestInit) => Promise<PlaidItemDetail[]>;
export declare const getListPlaidItemsQueryKey: () => readonly ["/api/plaid/items"];
export declare const getListPlaidItemsQueryOptions: <TData = Awaited<ReturnType<typeof listPlaidItems>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listPlaidItems>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listPlaidItems>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListPlaidItemsQueryResult = NonNullable<Awaited<ReturnType<typeof listPlaidItems>>>;
export type ListPlaidItemsQueryError = ErrorType<unknown>;
export declare function useListPlaidItems<TData = Awaited<ReturnType<typeof listPlaidItems>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listPlaidItems>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary (#725) Clear the `refreshProductDisabledAt` short-circuit stamp
on a single Plaid item so the next manual Sync actually calls
/transactions/refresh. Surfaced as a "Re-enable refresh" link
on the Settings bank tile after a user enables the
`transactions_refresh` add-on on their Plaid Dashboard.
Idempotent — returns the refreshed PlaidItemDetail with
`refreshProductDisabledAt: null`.

 */
export declare const getClearPlaidItemRefreshDisabledUrl: (id: string) => string;
export declare const clearPlaidItemRefreshDisabled: (id: string, options?: RequestInit) => Promise<PlaidItemDetail>;
export declare const getClearPlaidItemRefreshDisabledMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof clearPlaidItemRefreshDisabled>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof clearPlaidItemRefreshDisabled>>, TError, {
    id: string;
}, TContext>;
export type ClearPlaidItemRefreshDisabledMutationResult = NonNullable<Awaited<ReturnType<typeof clearPlaidItemRefreshDisabled>>>;
export type ClearPlaidItemRefreshDisabledMutationError = ErrorType<void>;
/**
 * @summary (#725) Clear the `refreshProductDisabledAt` short-circuit stamp
on a single Plaid item so the next manual Sync actually calls
/transactions/refresh. Surfaced as a "Re-enable refresh" link
on the Settings bank tile after a user enables the
`transactions_refresh` add-on on their Plaid Dashboard.
Idempotent — returns the refreshed PlaidItemDetail with
`refreshProductDisabledAt: null`.

 */
export declare const useClearPlaidItemRefreshDisabled: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof clearPlaidItemRefreshDisabled>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof clearPlaidItemRefreshDisabled>>, TError, {
    id: string;
}, TContext>;
export declare const getDeletePlaidItemUrl: (id: string) => string;
export declare const deletePlaidItem: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeletePlaidItemMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deletePlaidItem>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deletePlaidItem>>, TError, {
    id: string;
}, TContext>;
export type DeletePlaidItemMutationResult = NonNullable<Awaited<ReturnType<typeof deletePlaidItem>>>;
export type DeletePlaidItemMutationError = ErrorType<unknown>;
export declare const useDeletePlaidItem: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deletePlaidItem>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deletePlaidItem>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary (#279) Most recent Plaid sync attempts for a single linked item.
Powers the Settings → Linked banks "Recent activity" expander
so users can spot a flaky bank link (e.g. "failed 4 of the
last 10 syncs") instead of only seeing the latest
`lastSyncError` snapshot. Newest first; capped server-side at
~20 rows.

 */
export declare const getListPlaidSyncAttemptsUrl: (id: string) => string;
export declare const listPlaidSyncAttempts: (id: string, options?: RequestInit) => Promise<PlaidSyncAttemptsResult>;
export declare const getListPlaidSyncAttemptsQueryKey: (id: string) => readonly [`/api/plaid/items/${string}/sync-attempts`];
export declare const getListPlaidSyncAttemptsQueryOptions: <TData = Awaited<ReturnType<typeof listPlaidSyncAttempts>>, TError = ErrorType<void>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listPlaidSyncAttempts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listPlaidSyncAttempts>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListPlaidSyncAttemptsQueryResult = NonNullable<Awaited<ReturnType<typeof listPlaidSyncAttempts>>>;
export type ListPlaidSyncAttemptsQueryError = ErrorType<void>;
/**
 * @summary (#279) Most recent Plaid sync attempts for a single linked item.
Powers the Settings → Linked banks "Recent activity" expander
so users can spot a flaky bank link (e.g. "failed 4 of the
last 10 syncs") instead of only seeing the latest
`lastSyncError` snapshot. Newest first; capped server-side at
~20 rows.

 */
export declare function useListPlaidSyncAttempts<TData = Awaited<ReturnType<typeof listPlaidSyncAttempts>>, TError = ErrorType<void>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listPlaidSyncAttempts>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary (#361) Override the first-sync `import_cutoff_date` for a
single Plaid account. Allowed only while
`firstSyncCompletedAt` is still null — once the first sync
has stamped that timestamp the gate is permanently off and a
later override would silently do nothing (returns 409
instead). Pass `null` to clear the cutoff so the first sync
inserts every row Plaid returns.

 */
export declare const getUpdatePlaidImportCutoffDateUrl: (id: string) => string;
export declare const updatePlaidImportCutoffDate: (id: string, updatePlaidImportCutoffDateBody: UpdatePlaidImportCutoffDateBody, options?: RequestInit) => Promise<UpdatePlaidImportCutoffDate200>;
export declare const getUpdatePlaidImportCutoffDateMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updatePlaidImportCutoffDate>>, TError, {
        id: string;
        data: BodyType<UpdatePlaidImportCutoffDateBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updatePlaidImportCutoffDate>>, TError, {
    id: string;
    data: BodyType<UpdatePlaidImportCutoffDateBody>;
}, TContext>;
export type UpdatePlaidImportCutoffDateMutationResult = NonNullable<Awaited<ReturnType<typeof updatePlaidImportCutoffDate>>>;
export type UpdatePlaidImportCutoffDateMutationBody = BodyType<UpdatePlaidImportCutoffDateBody>;
export type UpdatePlaidImportCutoffDateMutationError = ErrorType<void>;
/**
 * @summary (#361) Override the first-sync `import_cutoff_date` for a
single Plaid account. Allowed only while
`firstSyncCompletedAt` is still null — once the first sync
has stamped that timestamp the gate is permanently off and a
later override would silently do nothing (returns 409
instead). Pass `null` to clear the cutoff so the first sync
inserts every row Plaid returns.

 */
export declare const useUpdatePlaidImportCutoffDate: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updatePlaidImportCutoffDate>>, TError, {
        id: string;
        data: BodyType<UpdatePlaidImportCutoffDateBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updatePlaidImportCutoffDate>>, TError, {
    id: string;
    data: BodyType<UpdatePlaidImportCutoffDateBody>;
}, TContext>;
/**
 * @summary (#274) Persist the user's dismissal of the dashboard "bank
consent expiring soon" banner for this item. The server stamps
`consentWarningDismissedForCutoff` with the current
`consentExpirationAt`, so the alert stays hidden across page
reloads but re-surfaces automatically if Plaid moves the
cutoff (e.g. after a successful re-consent).

 */
export declare const getDismissPlaidExpirationWarningUrl: (id: string) => string;
export declare const dismissPlaidExpirationWarning: (id: string, options?: RequestInit) => Promise<PlaidItemDetail>;
export declare const getDismissPlaidExpirationWarningMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof dismissPlaidExpirationWarning>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof dismissPlaidExpirationWarning>>, TError, {
    id: string;
}, TContext>;
export type DismissPlaidExpirationWarningMutationResult = NonNullable<Awaited<ReturnType<typeof dismissPlaidExpirationWarning>>>;
export type DismissPlaidExpirationWarningMutationError = ErrorType<unknown>;
/**
 * @summary (#274) Persist the user's dismissal of the dashboard "bank
consent expiring soon" banner for this item. The server stamps
`consentWarningDismissedForCutoff` with the current
`consentExpirationAt`, so the alert stays hidden across page
reloads but re-surfaces automatically if Plaid moves the
cutoff (e.g. after a successful re-consent).

 */
export declare const useDismissPlaidExpirationWarning: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof dismissPlaidExpirationWarning>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof dismissPlaidExpirationWarning>>, TError, {
    id: string;
}, TContext>;
export declare const getSyncPlaidTransactionsUrl: () => string;
export declare const syncPlaidTransactions: (plaidSyncInput?: PlaidSyncInput, options?: RequestInit) => Promise<PlaidSyncResult>;
export declare const getSyncPlaidTransactionsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof syncPlaidTransactions>>, TError, {
        data: BodyType<PlaidSyncInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof syncPlaidTransactions>>, TError, {
    data: BodyType<PlaidSyncInput>;
}, TContext>;
export type SyncPlaidTransactionsMutationResult = NonNullable<Awaited<ReturnType<typeof syncPlaidTransactions>>>;
export type SyncPlaidTransactionsMutationBody = BodyType<PlaidSyncInput>;
export type SyncPlaidTransactionsMutationError = ErrorType<unknown>;
export declare const useSyncPlaidTransactions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof syncPlaidTransactions>>, TError, {
        data: BodyType<PlaidSyncInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof syncPlaidTransactions>>, TError, {
    data: BodyType<PlaidSyncInput>;
}, TContext>;
export declare const getGetPlaidEnvironmentUrl: () => string;
export declare const getPlaidEnvironment: (options?: RequestInit) => Promise<PlaidEnvironmentInfo>;
export declare const getGetPlaidEnvironmentQueryKey: () => readonly ["/api/plaid/environment"];
export declare const getGetPlaidEnvironmentQueryOptions: <TData = Awaited<ReturnType<typeof getPlaidEnvironment>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getPlaidEnvironment>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getPlaidEnvironment>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetPlaidEnvironmentQueryResult = NonNullable<Awaited<ReturnType<typeof getPlaidEnvironment>>>;
export type GetPlaidEnvironmentQueryError = ErrorType<unknown>;
export declare function useGetPlaidEnvironment<TData = Awaited<ReturnType<typeof getPlaidEnvironment>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getPlaidEnvironment>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary (#253) Manually refresh `consent_expiration_time` for every Plaid
item belonging to the caller. Same code path as the daily 03:17
UTC cron job — exposed so users can self-serve from Settings when
they suspect the disconnect-date countdown is stale, without
waiting up to 24h for the next scheduled run.

 */
export declare const getRefreshPlaidConsentExpirationsUrl: () => string;
export declare const refreshPlaidConsentExpirations: (options?: RequestInit) => Promise<PlaidConsentRefreshResult>;
export declare const getRefreshPlaidConsentExpirationsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof refreshPlaidConsentExpirations>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof refreshPlaidConsentExpirations>>, TError, void, TContext>;
export type RefreshPlaidConsentExpirationsMutationResult = NonNullable<Awaited<ReturnType<typeof refreshPlaidConsentExpirations>>>;
export type RefreshPlaidConsentExpirationsMutationError = ErrorType<unknown>;
/**
 * @summary (#253) Manually refresh `consent_expiration_time` for every Plaid
item belonging to the caller. Same code path as the daily 03:17
UTC cron job — exposed so users can self-serve from Settings when
they suspect the disconnect-date countdown is stale, without
waiting up to 24h for the next scheduled run.

 */
export declare const useRefreshPlaidConsentExpirations: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof refreshPlaidConsentExpirations>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof refreshPlaidConsentExpirations>>, TError, void, TContext>;
/**
 * @summary (#397, #550) Owner-only manual trigger for the daily Plaid
malformed-access-token health check. Same code path the 03:02
UTC cron runs unattended; exposed so an operator who just
investigated a spike alert can re-run the sweep from the app
and see the refreshed `{ scanned, flagged, flaggedItems }`
summary plus the re-evaluated alert outcome inline, instead of
waiting for tomorrow morning's cron tick.

 */
export declare const getRunPlaidMalformedTokenSweepUrl: () => string;
export declare const runPlaidMalformedTokenSweep: (options?: RequestInit) => Promise<PlaidMalformedTokenSweepResult>;
export declare const getRunPlaidMalformedTokenSweepMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runPlaidMalformedTokenSweep>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof runPlaidMalformedTokenSweep>>, TError, void, TContext>;
export type RunPlaidMalformedTokenSweepMutationResult = NonNullable<Awaited<ReturnType<typeof runPlaidMalformedTokenSweep>>>;
export type RunPlaidMalformedTokenSweepMutationError = ErrorType<unknown>;
/**
 * @summary (#397, #550) Owner-only manual trigger for the daily Plaid
malformed-access-token health check. Same code path the 03:02
UTC cron runs unattended; exposed so an operator who just
investigated a spike alert can re-run the sweep from the app
and see the refreshed `{ scanned, flagged, flaggedItems }`
summary plus the re-evaluated alert outcome inline, instead of
waiting for tomorrow morning's cron tick.

 */
export declare const useRunPlaidMalformedTokenSweep: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof runPlaidMalformedTokenSweep>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof runPlaidMalformedTokenSweep>>, TError, void, TContext>;
export declare const getCleanupNonProdPlaidItemsUrl: () => string;
export declare const cleanupNonProdPlaidItems: (options?: RequestInit) => Promise<CleanupNonProdPlaidItems200>;
export declare const getCleanupNonProdPlaidItemsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof cleanupNonProdPlaidItems>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof cleanupNonProdPlaidItems>>, TError, void, TContext>;
export type CleanupNonProdPlaidItemsMutationResult = NonNullable<Awaited<ReturnType<typeof cleanupNonProdPlaidItems>>>;
export type CleanupNonProdPlaidItemsMutationError = ErrorType<unknown>;
export declare const useCleanupNonProdPlaidItems: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof cleanupNonProdPlaidItems>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof cleanupNonProdPlaidItems>>, TError, void, TContext>;
export declare const getGetBillsSummaryUrl: (params?: GetBillsSummaryParams) => string;
export declare const getBillsSummary: (params?: GetBillsSummaryParams, options?: RequestInit) => Promise<BillsSummary>;
export declare const getGetBillsSummaryQueryKey: (params?: GetBillsSummaryParams) => readonly ["/api/bills/summary", ...GetBillsSummaryParams[]];
export declare const getGetBillsSummaryQueryOptions: <TData = Awaited<ReturnType<typeof getBillsSummary>>, TError = ErrorType<unknown>>(params?: GetBillsSummaryParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBillsSummary>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getBillsSummary>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetBillsSummaryQueryResult = NonNullable<Awaited<ReturnType<typeof getBillsSummary>>>;
export type GetBillsSummaryQueryError = ErrorType<unknown>;
export declare function useGetBillsSummary<TData = Awaited<ReturnType<typeof getBillsSummary>>, TError = ErrorType<unknown>>(params?: GetBillsSummaryParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getBillsSummary>>, TError, TData>;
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
 * @summary Returns information about the current authenticated user, including whether they are the owner.
 */
export declare const getGetMeUrl: () => string;
export declare const getMe: (options?: RequestInit) => Promise<MeResponse>;
export declare const getGetMeQueryKey: () => readonly ["/api/me"];
export declare const getGetMeQueryOptions: <TData = Awaited<ReturnType<typeof getMe>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getMe>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getMe>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetMeQueryResult = NonNullable<Awaited<ReturnType<typeof getMe>>>;
export type GetMeQueryError = ErrorType<unknown>;
/**
 * @summary Returns information about the current authenticated user, including whether they are the owner.
 */
export declare function useGetMe<TData = Awaited<ReturnType<typeof getMe>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getMe>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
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
 * @summary List all invitations (owner only).
 */
export declare const getListInvitationsUrl: () => string;
export declare const listInvitations: (options?: RequestInit) => Promise<Invitation[]>;
export declare const getListInvitationsQueryKey: () => readonly ["/api/invitations"];
export declare const getListInvitationsQueryOptions: <TData = Awaited<ReturnType<typeof listInvitations>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listInvitations>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listInvitations>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListInvitationsQueryResult = NonNullable<Awaited<ReturnType<typeof listInvitations>>>;
export type ListInvitationsQueryError = ErrorType<void>;
/**
 * @summary List all invitations (owner only).
 */
export declare function useListInvitations<TData = Awaited<ReturnType<typeof listInvitations>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listInvitations>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Send a new invitation by email (owner only).
 */
export declare const getCreateInvitationUrl: () => string;
export declare const createInvitation: (createInvitationInput: CreateInvitationInput, options?: RequestInit) => Promise<Invitation>;
export declare const getCreateInvitationMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createInvitation>>, TError, {
        data: BodyType<CreateInvitationInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createInvitation>>, TError, {
    data: BodyType<CreateInvitationInput>;
}, TContext>;
export type CreateInvitationMutationResult = NonNullable<Awaited<ReturnType<typeof createInvitation>>>;
export type CreateInvitationMutationBody = BodyType<CreateInvitationInput>;
export type CreateInvitationMutationError = ErrorType<void>;
/**
 * @summary Send a new invitation by email (owner only).
 */
export declare const useCreateInvitation: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createInvitation>>, TError, {
        data: BodyType<CreateInvitationInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createInvitation>>, TError, {
    data: BodyType<CreateInvitationInput>;
}, TContext>;
/**
 * @summary Revoke a pending invitation (owner only).
 */
export declare const getRevokeInvitationUrl: (id: string) => string;
export declare const revokeInvitation: (id: string, options?: RequestInit) => Promise<Invitation>;
export declare const getRevokeInvitationMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof revokeInvitation>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof revokeInvitation>>, TError, {
    id: string;
}, TContext>;
export type RevokeInvitationMutationResult = NonNullable<Awaited<ReturnType<typeof revokeInvitation>>>;
export type RevokeInvitationMutationError = ErrorType<void>;
/**
 * @summary Revoke a pending invitation (owner only).
 */
export declare const useRevokeInvitation: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof revokeInvitation>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof revokeInvitation>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Resend a pending invitation (owner only). Revokes the existing invite and creates a new one for the same email.
 */
export declare const getResendInvitationUrl: (id: string) => string;
export declare const resendInvitation: (id: string, options?: RequestInit) => Promise<Invitation>;
export declare const getResendInvitationMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof resendInvitation>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof resendInvitation>>, TError, {
    id: string;
}, TContext>;
export type ResendInvitationMutationResult = NonNullable<Awaited<ReturnType<typeof resendInvitation>>>;
export type ResendInvitationMutationError = ErrorType<void>;
/**
 * @summary Resend a pending invitation (owner only). Revokes the existing invite and creates a new one for the same email.
 */
export declare const useResendInvitation: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof resendInvitation>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof resendInvitation>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Check whether the given email has a pending invitation. Public endpoint used by the sign-in page to help invited users who try to sign in before accepting their email invite.
 */
export declare const getCheckInvitationUrl: () => string;
export declare const checkInvitation: (checkInvitationInput: CheckInvitationInput, options?: RequestInit) => Promise<CheckInvitationResult>;
export declare const getCheckInvitationMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof checkInvitation>>, TError, {
        data: BodyType<CheckInvitationInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof checkInvitation>>, TError, {
    data: BodyType<CheckInvitationInput>;
}, TContext>;
export type CheckInvitationMutationResult = NonNullable<Awaited<ReturnType<typeof checkInvitation>>>;
export type CheckInvitationMutationBody = BodyType<CheckInvitationInput>;
export type CheckInvitationMutationError = ErrorType<unknown>;
/**
 * @summary Check whether the given email has a pending invitation. Public endpoint used by the sign-in page to help invited users who try to sign in before accepting their email invite.
 */
export declare const useCheckInvitation: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof checkInvitation>>, TError, {
        data: BodyType<CheckInvitationInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof checkInvitation>>, TError, {
    data: BodyType<CheckInvitationInput>;
}, TContext>;
/**
 * @summary List all current members (owner only).
 */
export declare const getListMembersUrl: () => string;
export declare const listMembers: (options?: RequestInit) => Promise<Member[]>;
export declare const getListMembersQueryKey: () => readonly ["/api/members"];
export declare const getListMembersQueryOptions: <TData = Awaited<ReturnType<typeof listMembers>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listMembers>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listMembers>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListMembersQueryResult = NonNullable<Awaited<ReturnType<typeof listMembers>>>;
export type ListMembersQueryError = ErrorType<void>;
/**
 * @summary List all current members (owner only).
 */
export declare function useListMembers<TData = Awaited<ReturnType<typeof listMembers>>, TError = ErrorType<void>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listMembers>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Remove a member's access (owner only). Deletes the Clerk user and their profile row.
 */
export declare const getRemoveMemberUrl: (id: string) => string;
export declare const removeMember: (id: string, options?: RequestInit) => Promise<void>;
export declare const getRemoveMemberMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof removeMember>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof removeMember>>, TError, {
    id: string;
}, TContext>;
export type RemoveMemberMutationResult = NonNullable<Awaited<ReturnType<typeof removeMember>>>;
export type RemoveMemberMutationError = ErrorType<void>;
/**
 * @summary Remove a member's access (owner only). Deletes the Clerk user and their profile row.
 */
export declare const useRemoveMember: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof removeMember>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof removeMember>>, TError, {
    id: string;
}, TContext>;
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
 * @summary (Owner) Re-run the liability ledger and claim confirmation passes
 */
export declare const getReconcileDebtPlanUrl: () => string;
export declare const reconcileDebtPlan: (options?: RequestInit) => Promise<DebtPlanReconcileResult>;
export declare const getReconcileDebtPlanMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof reconcileDebtPlan>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof reconcileDebtPlan>>, TError, void, TContext>;
export type ReconcileDebtPlanMutationResult = NonNullable<Awaited<ReturnType<typeof reconcileDebtPlan>>>;
export type ReconcileDebtPlanMutationError = ErrorType<unknown>;
/**
 * @summary (Owner) Re-run the liability ledger and claim confirmation passes
 */
export declare const useReconcileDebtPlan: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof reconcileDebtPlan>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof reconcileDebtPlan>>, TError, void, TContext>;
/**
 * @summary (Owner) Write the day's debt progress snapshot and reached milestones
 */
export declare const getSnapshotDebtPlanUrl: (params?: SnapshotDebtPlanParams) => string;
export declare const snapshotDebtPlan: (params?: SnapshotDebtPlanParams, options?: RequestInit) => Promise<DebtPlanSnapshotResult>;
export declare const getSnapshotDebtPlanMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof snapshotDebtPlan>>, TError, {
        params?: SnapshotDebtPlanParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof snapshotDebtPlan>>, TError, {
    params?: SnapshotDebtPlanParams;
}, TContext>;
export type SnapshotDebtPlanMutationResult = NonNullable<Awaited<ReturnType<typeof snapshotDebtPlan>>>;
export type SnapshotDebtPlanMutationError = ErrorType<unknown>;
/**
 * @summary (Owner) Write the day's debt progress snapshot and reached milestones
 */
export declare const useSnapshotDebtPlan: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof snapshotDebtPlan>>, TError, {
        params?: SnapshotDebtPlanParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof snapshotDebtPlan>>, TError, {
    params?: SnapshotDebtPlanParams;
}, TContext>;
/**
 * Rows of the nightly `household_metrics_daily` snapshot, oldest first, for `from`..`to` inclusive (default: the last 30 days ending today; at most 93 days). `latest` is the newest row on or before `to`, even when it is older than `from`. Read-only: nothing is computed on this request.
 * @summary The household's daily progress metrics over a range of days
 */
export declare const getGetMetricsUrl: (params?: GetMetricsParams) => string;
export declare const getMetrics: (params?: GetMetricsParams, options?: RequestInit) => Promise<MetricsResponse>;
export declare const getGetMetricsQueryKey: (params?: GetMetricsParams) => readonly ["/api/metrics", ...GetMetricsParams[]];
export declare const getGetMetricsQueryOptions: <TData = Awaited<ReturnType<typeof getMetrics>>, TError = ErrorType<void>>(params?: GetMetricsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getMetrics>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getMetrics>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetMetricsQueryResult = NonNullable<Awaited<ReturnType<typeof getMetrics>>>;
export type GetMetricsQueryError = ErrorType<void>;
/**
 * @summary The household's daily progress metrics over a range of days
 */
export declare function useGetMetrics<TData = Awaited<ReturnType<typeof getMetrics>>, TError = ErrorType<void>>(params?: GetMetricsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getMetrics>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * Writes the day's debt progress snapshots, reached milestones and metrics row. `date` defaults to today and may not be in the future. A past day is rebuilt from the stored snapshots; its point-in-time fields are kept.
 * @summary (Owner) Run the nightly snapshot for one day now
 */
export declare const getRecomputeMetricsUrl: (params?: RecomputeMetricsParams) => string;
export declare const recomputeMetrics: (params?: RecomputeMetricsParams, options?: RequestInit) => Promise<MetricsRecomputeResult>;
export declare const getRecomputeMetricsMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof recomputeMetrics>>, TError, {
        params?: RecomputeMetricsParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof recomputeMetrics>>, TError, {
    params?: RecomputeMetricsParams;
}, TContext>;
export type RecomputeMetricsMutationResult = NonNullable<Awaited<ReturnType<typeof recomputeMetrics>>>;
export type RecomputeMetricsMutationError = ErrorType<unknown>;
/**
 * @summary (Owner) Run the nightly snapshot for one day now
 */
export declare const useRecomputeMetrics: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof recomputeMetrics>>, TError, {
        params?: RecomputeMetricsParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof recomputeMetrics>>, TError, {
    params?: RecomputeMetricsParams;
}, TContext>;
/**
 * Every figure the app's headline surfaces show, read once at one instant so no two tiles can quote different moments. Each field is produced by the same function the owning page's endpoint calls — bank/forecast from computeCashSignal, spend from buildSpendingFacts, bills from buildBillsSummary, payoff from @workspace/avalanche-core, review count from computeReviewCount, position from buildMoneyPosition (as GET /money/position), monthAllowance from readMonthAllowance (as GET /money/period-breakdown?period=month: plan, actual, remaining, over) — and an integration test asserts each one equals the owning endpoint's value to the cent. The debt field carries a PERCENTAGE ONLY; this response never contains a balance or an amount owed, because it is what the landing page paints.
 * @summary One shared snapshot of the household's core numbers (the spine)
 */
export declare const getGetSpineUrl: () => string;
export declare const getSpine: (options?: RequestInit) => Promise<Spine>;
export declare const getGetSpineQueryKey: () => readonly ["/api/spine"];
export declare const getGetSpineQueryOptions: <TData = Awaited<ReturnType<typeof getSpine>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getSpine>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getSpine>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetSpineQueryResult = NonNullable<Awaited<ReturnType<typeof getSpine>>>;
export type GetSpineQueryError = ErrorType<unknown>;
/**
 * @summary One shared snapshot of the household's core numbers (the spine)
 */
export declare function useGetSpine<TData = Awaited<ReturnType<typeof getSpine>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getSpine>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * computePosition (avalanche-core) over one read of the household: the forecast curve computeCashSignal builds (the spine's own horizon of 90 days), the current Sunday–Saturday week classified by classifyMovement, the weekly cap from allowance_plans and the bank's freshness. The spine's `position` is the same call; an integration test asserts they agree to the cent. Never carries credit, a limit, a debt balance or an amount owed.
 * @summary How much is safe to spend now, until payday and this week (the money position)
 */
export declare const getGetMoneyPositionUrl: () => string;
export declare const getMoneyPosition: (options?: RequestInit) => Promise<MoneyPosition>;
export declare const getGetMoneyPositionQueryKey: () => readonly ["/api/money/position"];
export declare const getGetMoneyPositionQueryOptions: <TData = Awaited<ReturnType<typeof getMoneyPosition>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getMoneyPosition>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getMoneyPosition>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetMoneyPositionQueryResult = NonNullable<Awaited<ReturnType<typeof getMoneyPosition>>>;
export type GetMoneyPositionQueryError = ErrorType<unknown>;
/**
 * @summary How much is safe to spend now, until payday and this week (the money position)
 */
export declare function useGetMoneyPosition<TData = Awaited<ReturnType<typeof getMoneyPosition>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getMoneyPosition>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * evaluateAfford (avalanche-core) over one read of the household — the same read GET /money/position makes, plus the debt plan's debts and settings and this month's category plans. The purchase is one more outflow on the same curve: the curve is re-walked, the position re-computed (a purchase this week counts against this week's cap) and the debt-free range re-run with that month's extra cut when what is left until payday falls under it. A $0 purchase reproduces the baseline to the cent, and a purchase never shows a higher figure than the baseline. Stateless; nothing is written.
 * @summary Can we afford this? One purchase against the money position, before and after
 */
export declare const getEvaluateAffordUrl: () => string;
export declare const evaluateAfford: (evaluateAffordBody: EvaluateAffordBody, options?: RequestInit) => Promise<AffordResult>;
export declare const getEvaluateAffordMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof evaluateAfford>>, TError, {
        data: BodyType<EvaluateAffordBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof evaluateAfford>>, TError, {
    data: BodyType<EvaluateAffordBody>;
}, TContext>;
export type EvaluateAffordMutationResult = NonNullable<Awaited<ReturnType<typeof evaluateAfford>>>;
export type EvaluateAffordMutationBody = BodyType<EvaluateAffordBody>;
export type EvaluateAffordMutationError = ErrorType<void>;
/**
 * @summary Can we afford this? One purchase against the money position, before and after
 */
export declare const useEvaluateAfford: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof evaluateAfford>>, TError, {
        data: BodyType<EvaluateAffordBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof evaluateAfford>>, TError, {
    data: BodyType<EvaluateAffordBody>;
}, TContext>;
/**
 * @summary The household's allowance plans, the plan in effect now, the suggested weekly cap with its working, and amounts a plan may start from
 */
export declare const getListAllowancePlansUrl: () => string;
export declare const listAllowancePlans: (options?: RequestInit) => Promise<AllowancePlans>;
export declare const getListAllowancePlansQueryKey: () => readonly ["/api/allowance-plans"];
export declare const getListAllowancePlansQueryOptions: <TData = Awaited<ReturnType<typeof listAllowancePlans>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAllowancePlans>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listAllowancePlans>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListAllowancePlansQueryResult = NonNullable<Awaited<ReturnType<typeof listAllowancePlans>>>;
export type ListAllowancePlansQueryError = ErrorType<unknown>;
/**
 * @summary The household's allowance plans, the plan in effect now, the suggested weekly cap with its working, and amounts a plan may start from
 */
export declare function useListAllowancePlans<TData = Awaited<ReturnType<typeof listAllowancePlans>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAllowancePlans>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (S2) The owner's confirmed "Use $X as the weekly plan from this week". A weekly plan starts on a household week start (Sunday, America/Chicago), a monthly one on the 1st, this period or later; the amount is more than $0, dollars and cents. A household-pool row already starting that day is updated (`created: false`); otherwise one is inserted. Rows of past periods are never touched. Written only through allowancePlanWriter.ts, which no job or agent may import. (F1) With `dryRun=1` nothing is written: the answer is an AllowancePlanDryRun.
 * @summary Set the household's weekly or monthly plan from this period on (household owner only)
 */
export declare const getCreateAllowancePlanUrl: (params?: CreateAllowancePlanParams) => string;
export declare const createAllowancePlan: (createAllowancePlanBody: CreateAllowancePlanBody, params?: CreateAllowancePlanParams, options?: RequestInit) => Promise<AllowancePlanSaved | AllowancePlanDryRun>;
export declare const getCreateAllowancePlanMutationOptions: <TError = ErrorType<void | PlanUnsafe>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createAllowancePlan>>, TError, {
        data: BodyType<CreateAllowancePlanBody>;
        params?: CreateAllowancePlanParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createAllowancePlan>>, TError, {
    data: BodyType<CreateAllowancePlanBody>;
    params?: CreateAllowancePlanParams;
}, TContext>;
export type CreateAllowancePlanMutationResult = NonNullable<Awaited<ReturnType<typeof createAllowancePlan>>>;
export type CreateAllowancePlanMutationBody = BodyType<CreateAllowancePlanBody>;
export type CreateAllowancePlanMutationError = ErrorType<void | PlanUnsafe>;
/**
 * @summary Set the household's weekly or monthly plan from this period on (household owner only)
 */
export declare const useCreateAllowancePlan: <TError = ErrorType<void | PlanUnsafe>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createAllowancePlan>>, TError, {
        data: BodyType<CreateAllowancePlanBody>;
        params?: CreateAllowancePlanParams;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createAllowancePlan>>, TError, {
    data: BodyType<CreateAllowancePlanBody>;
    params?: CreateAllowancePlanParams;
}, TContext>;
/**
 * (S2) Never rewrites history. A row that started before the current period (this week's Sunday, or this month's 1st) is left as it is — past weeks keep the cap they were judged against — and the edit is written as the plan from the current period (or `effectiveFrom`) on: that day's row is updated or a new one inserted (`created: true`). A row starting in the current period or later is edited in place. A new `effectiveFrom` must be a period start (Sunday / the 1st), this period or later.
 * @summary Set a plan's amount (household owner only; writes source "owner"); a plan a past week used is kept and a new one starts now
 */
export declare const getUpdateAllowancePlanUrl: (id: string) => string;
export declare const updateAllowancePlan: (id: string, allowancePlanUpdate: AllowancePlanUpdate, options?: RequestInit) => Promise<AllowancePlanSaved>;
export declare const getUpdateAllowancePlanMutationOptions: <TError = ErrorType<void | PlanUnsafe>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateAllowancePlan>>, TError, {
        id: string;
        data: BodyType<AllowancePlanUpdate>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateAllowancePlan>>, TError, {
    id: string;
    data: BodyType<AllowancePlanUpdate>;
}, TContext>;
export type UpdateAllowancePlanMutationResult = NonNullable<Awaited<ReturnType<typeof updateAllowancePlan>>>;
export type UpdateAllowancePlanMutationBody = BodyType<AllowancePlanUpdate>;
export type UpdateAllowancePlanMutationError = ErrorType<void | PlanUnsafe>;
/**
 * @summary Set a plan's amount (household owner only; writes source "owner"); a plan a past week used is kept and a new one starts now
 */
export declare const useUpdateAllowancePlan: <TError = ErrorType<void | PlanUnsafe>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateAllowancePlan>>, TError, {
        id: string;
        data: BodyType<AllowancePlanUpdate>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateAllowancePlan>>, TError, {
    id: string;
    data: BodyType<AllowancePlanUpdate>;
}, TContext>;
/**
 * computeWaysBack (avalanche-core) over the money position (the same read GET /money/position makes) and the rows of this week and the 8 before it, classified by classifyMovement and read through allowanceRowOf (S6: a refund nets its category, as every allowance figure nets it). Code only; every amount is WHOLE CENTS (integers). Read-only: nothing is written.
 * @summary A way back when the week is over — how far over, what is left per day, what to trim, next week carried
 */
export declare const getGetWaysBackUrl: () => string;
export declare const getWaysBack: (options?: RequestInit) => Promise<WaysBack>;
export declare const getGetWaysBackQueryKey: () => readonly ["/api/money/ways-back"];
export declare const getGetWaysBackQueryOptions: <TData = Awaited<ReturnType<typeof getWaysBack>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWaysBack>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getWaysBack>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetWaysBackQueryResult = NonNullable<Awaited<ReturnType<typeof getWaysBack>>>;
export type GetWaysBackQueryError = ErrorType<unknown>;
/**
 * @summary A way back when the week is over — how far over, what is left per day, what to trim, next week carried
 */
export declare function useGetWaysBack<TData = Awaited<ReturnType<typeof getWaysBack>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getWaysBack>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * week = the weekly allowance (the cap's pool: weekly-flagged + unfiled spending — exactly GET /money/position's spentWeekDiscretionary, and for the current week built from the very rows the position counted). month = the monthly allowance (monthly-flagged spending over the calendar month — exactly what the Monthly Spend hook counts). Refunds net per account and never below zero; `refundFloorAdjustment` is what that floor added, so Σ categories.amount + needsClassification.amount + refundFloorAdjustment = actual, to the cent. (F2) The plan comparison (remaining, over, withinPlan) reads `known` — confirmed purchases only; the unfiled rows with contrary evidence are `unresolved` (known + unresolved.amount = actual) and `provisional` says when they could change the answer. `actual` stays the money position's cautious figure. With no plan in effect (or a $0 one) the plan is "not_set" and remaining, over and withinPlan are null — never $0. Household America/Chicago dates. Read-only.
 * @summary Why over? One week's or month's allowance — plan, spent, left or over, and the rows behind it by category
 */
export declare const getGetPeriodBreakdownUrl: (params: GetPeriodBreakdownParams) => string;
export declare const getPeriodBreakdown: (params: GetPeriodBreakdownParams, options?: RequestInit) => Promise<PeriodBreakdown>;
export declare const getGetPeriodBreakdownQueryKey: (params?: GetPeriodBreakdownParams) => readonly ["/api/money/period-breakdown", ...GetPeriodBreakdownParams[]];
export declare const getGetPeriodBreakdownQueryOptions: <TData = Awaited<ReturnType<typeof getPeriodBreakdown>>, TError = ErrorType<void>>(params: GetPeriodBreakdownParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getPeriodBreakdown>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getPeriodBreakdown>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetPeriodBreakdownQueryResult = NonNullable<Awaited<ReturnType<typeof getPeriodBreakdown>>>;
export type GetPeriodBreakdownQueryError = ErrorType<void>;
/**
 * @summary Why over? One week's or month's allowance — plan, spent, left or over, and the rows behind it by category
 */
export declare function useGetPeriodBreakdown<TData = Awaited<ReturnType<typeof getPeriodBreakdown>>, TError = ErrorType<void>>(params: GetPeriodBreakdownParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getPeriodBreakdown>>, TError, TData>;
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
 * Upserts the household's carry-over for one week (unique on household, week and kind). amountCents is whole cents and must be negative: an adjustment can only LOWER a week. weekStart must be a Sunday, this week or later. The money position subtracts it from that week's remainingWeek.
 * @summary Start a week lower — carry an overage into it (household owner only)
 */
export declare const getCreateWeekAdjustmentUrl: () => string;
export declare const createWeekAdjustment: (createWeekAdjustmentBody: CreateWeekAdjustmentBody, options?: RequestInit) => Promise<WeekAdjustment>;
export declare const getCreateWeekAdjustmentMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createWeekAdjustment>>, TError, {
        data: BodyType<CreateWeekAdjustmentBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createWeekAdjustment>>, TError, {
    data: BodyType<CreateWeekAdjustmentBody>;
}, TContext>;
export type CreateWeekAdjustmentMutationResult = NonNullable<Awaited<ReturnType<typeof createWeekAdjustment>>>;
export type CreateWeekAdjustmentMutationBody = BodyType<CreateWeekAdjustmentBody>;
export type CreateWeekAdjustmentMutationError = ErrorType<void>;
/**
 * @summary Start a week lower — carry an overage into it (household owner only)
 */
export declare const useCreateWeekAdjustment: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createWeekAdjustment>>, TError, {
        data: BodyType<CreateWeekAdjustmentBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createWeekAdjustment>>, TError, {
    data: BodyType<CreateWeekAdjustmentBody>;
}, TContext>;
/**
 * @summary Remove a week's carry-over (household owner only)
 */
export declare const getDeleteWeekAdjustmentUrl: (weekStart: string) => string;
export declare const deleteWeekAdjustment: (weekStart: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteWeekAdjustmentMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteWeekAdjustment>>, TError, {
        weekStart: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteWeekAdjustment>>, TError, {
    weekStart: string;
}, TContext>;
export type DeleteWeekAdjustmentMutationResult = NonNullable<Awaited<ReturnType<typeof deleteWeekAdjustment>>>;
export type DeleteWeekAdjustmentMutationError = ErrorType<void>;
/**
 * @summary Remove a week's carry-over (household owner only)
 */
export declare const useDeleteWeekAdjustment: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteWeekAdjustment>>, TError, {
        weekStart: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteWeekAdjustment>>, TError, {
    weekStart: string;
}, TContext>;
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
 * @summary Open decisions (provisional or queued), oldest first.
 */
export declare const getListCategorizationReviewUrl: (params?: ListCategorizationReviewParams) => string;
export declare const listCategorizationReview: (params?: ListCategorizationReviewParams, options?: RequestInit) => Promise<ReviewQueue>;
export declare const getListCategorizationReviewQueryKey: (params?: ListCategorizationReviewParams) => readonly ["/api/categorization/review", ...ListCategorizationReviewParams[]];
export declare const getListCategorizationReviewQueryOptions: <TData = Awaited<ReturnType<typeof listCategorizationReview>>, TError = ErrorType<unknown>>(params?: ListCategorizationReviewParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listCategorizationReview>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listCategorizationReview>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListCategorizationReviewQueryResult = NonNullable<Awaited<ReturnType<typeof listCategorizationReview>>>;
export type ListCategorizationReviewQueryError = ErrorType<unknown>;
/**
 * @summary Open decisions (provisional or queued), oldest first.
 */
export declare function useListCategorizationReview<TData = Awaited<ReturnType<typeof listCategorizationReview>>, TError = ErrorType<unknown>>(params?: ListCategorizationReviewParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listCategorizationReview>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (P3) The same `total` GET /categorization/review returns, without listing or flagging any item. Read-only.
 * @summary How many open decisions wait in the review queue (the nav badge).
 */
export declare const getGetCategorizationReviewCountUrl: () => string;
export declare const getCategorizationReviewCount: (options?: RequestInit) => Promise<ReviewQueueCount>;
export declare const getGetCategorizationReviewCountQueryKey: () => readonly ["/api/categorization/review/count"];
export declare const getGetCategorizationReviewCountQueryOptions: <TData = Awaited<ReturnType<typeof getCategorizationReviewCount>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getCategorizationReviewCount>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getCategorizationReviewCount>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetCategorizationReviewCountQueryResult = NonNullable<Awaited<ReturnType<typeof getCategorizationReviewCount>>>;
export type GetCategorizationReviewCountQueryError = ErrorType<unknown>;
/**
 * @summary How many open decisions wait in the review queue (the nav badge).
 */
export declare function useGetCategorizationReviewCount<TData = Awaited<ReturnType<typeof getCategorizationReviewCount>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getCategorizationReviewCount>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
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
 * @summary Start a conversation with Ask
 */
export declare const getCreateAiConversationUrl: () => string;
export declare const createAiConversation: (options?: RequestInit) => Promise<AiConversation>;
export declare const getCreateAiConversationMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createAiConversation>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createAiConversation>>, TError, void, TContext>;
export type CreateAiConversationMutationResult = NonNullable<Awaited<ReturnType<typeof createAiConversation>>>;
export type CreateAiConversationMutationError = ErrorType<unknown>;
/**
 * @summary Start a conversation with Ask
 */
export declare const useCreateAiConversation: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createAiConversation>>, TError, void, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createAiConversation>>, TError, void, TContext>;
/**
 * @summary The signed-in person's conversations, newest first
 */
export declare const getListAiConversationsUrl: (params?: ListAiConversationsParams) => string;
export declare const listAiConversations: (params?: ListAiConversationsParams, options?: RequestInit) => Promise<AiConversationList>;
export declare const getListAiConversationsQueryKey: (params?: ListAiConversationsParams) => readonly ["/api/ai/conversations", ...ListAiConversationsParams[]];
export declare const getListAiConversationsQueryOptions: <TData = Awaited<ReturnType<typeof listAiConversations>>, TError = ErrorType<unknown>>(params?: ListAiConversationsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAiConversations>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listAiConversations>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListAiConversationsQueryResult = NonNullable<Awaited<ReturnType<typeof listAiConversations>>>;
export type ListAiConversationsQueryError = ErrorType<unknown>;
/**
 * @summary The signed-in person's conversations, newest first
 */
export declare function useListAiConversations<TData = Awaited<ReturnType<typeof listAiConversations>>, TError = ErrorType<unknown>>(params?: ListAiConversationsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAiConversations>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary One conversation with its messages (the polling fallback after a dropped stream)
 */
export declare const getGetAiConversationUrl: (id: string) => string;
export declare const getAiConversation: (id: string, options?: RequestInit) => Promise<AiConversationDetail>;
export declare const getGetAiConversationQueryKey: (id: string) => readonly [`/api/ai/conversations/${string}`];
export declare const getGetAiConversationQueryOptions: <TData = Awaited<ReturnType<typeof getAiConversation>>, TError = ErrorType<void>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAiConversation>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAiConversation>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAiConversationQueryResult = NonNullable<Awaited<ReturnType<typeof getAiConversation>>>;
export type GetAiConversationQueryError = ErrorType<void>;
/**
 * @summary One conversation with its messages (the polling fallback after a dropped stream)
 */
export declare function useGetAiConversation<TData = Awaited<ReturnType<typeof getAiConversation>>, TError = ErrorType<void>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAiConversation>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Changes Ask proposed, newest first (open by default)
 */
export declare const getListAgentProposalsUrl: (params?: ListAgentProposalsParams) => string;
export declare const listAgentProposals: (params?: ListAgentProposalsParams, options?: RequestInit) => Promise<AgentProposalList>;
export declare const getListAgentProposalsQueryKey: (params?: ListAgentProposalsParams) => readonly ["/api/agent/proposals", ...ListAgentProposalsParams[]];
export declare const getListAgentProposalsQueryOptions: <TData = Awaited<ReturnType<typeof listAgentProposals>>, TError = ErrorType<unknown>>(params?: ListAgentProposalsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAgentProposals>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listAgentProposals>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListAgentProposalsQueryResult = NonNullable<Awaited<ReturnType<typeof listAgentProposals>>>;
export type ListAgentProposalsQueryError = ErrorType<unknown>;
/**
 * @summary Changes Ask proposed, newest first (open by default)
 */
export declare function useListAgentProposals<TData = Awaited<ReturnType<typeof listAgentProposals>>, TError = ErrorType<unknown>>(params?: ListAgentProposalsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listAgentProposals>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Approve a proposal and apply it through the app's own writer
 */
export declare const getApproveAgentProposalUrl: (id: string) => string;
export declare const approveAgentProposal: (id: string, options?: RequestInit) => Promise<AgentProposal>;
export declare const getApproveAgentProposalMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof approveAgentProposal>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof approveAgentProposal>>, TError, {
    id: string;
}, TContext>;
export type ApproveAgentProposalMutationResult = NonNullable<Awaited<ReturnType<typeof approveAgentProposal>>>;
export type ApproveAgentProposalMutationError = ErrorType<void>;
/**
 * @summary Approve a proposal and apply it through the app's own writer
 */
export declare const useApproveAgentProposal: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof approveAgentProposal>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof approveAgentProposal>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary Reject a proposal
 */
export declare const getRejectAgentProposalUrl: (id: string) => string;
export declare const rejectAgentProposal: (id: string, options?: RequestInit) => Promise<AgentProposal>;
export declare const getRejectAgentProposalMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof rejectAgentProposal>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof rejectAgentProposal>>, TError, {
    id: string;
}, TContext>;
export type RejectAgentProposalMutationResult = NonNullable<Awaited<ReturnType<typeof rejectAgentProposal>>>;
export type RejectAgentProposalMutationError = ErrorType<void>;
/**
 * @summary Reject a proposal
 */
export declare const useRejectAgentProposal: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof rejectAgentProposal>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof rejectAgentProposal>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary What the household (or Ask, visibly) keeps in memory
 */
export declare const getListMemoryUrl: () => string;
export declare const listMemory: (options?: RequestInit) => Promise<MemoryList>;
export declare const getListMemoryQueryKey: () => readonly ["/api/memory"];
export declare const getListMemoryQueryOptions: <TData = Awaited<ReturnType<typeof listMemory>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listMemory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listMemory>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListMemoryQueryResult = NonNullable<Awaited<ReturnType<typeof listMemory>>>;
export type ListMemoryQueryError = ErrorType<unknown>;
/**
 * @summary What the household (or Ask, visibly) keeps in memory
 */
export declare function useListMemory<TData = Awaited<ReturnType<typeof listMemory>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listMemory>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary State a preference or decision (replaces what the key held)
 */
export declare const getPutMemoryUrl: (scope: "categorization" | "spending" | "debt" | "general", key: string) => string;
export declare const putMemory: (scope: "categorization" | "spending" | "debt" | "general", key: string, putMemoryBody: PutMemoryBody, options?: RequestInit) => Promise<MemoryItem>;
export declare const getPutMemoryMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof putMemory>>, TError, {
        scope: "categorization" | "spending" | "debt" | "general";
        key: string;
        data: BodyType<PutMemoryBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof putMemory>>, TError, {
    scope: "categorization" | "spending" | "debt" | "general";
    key: string;
    data: BodyType<PutMemoryBody>;
}, TContext>;
export type PutMemoryMutationResult = NonNullable<Awaited<ReturnType<typeof putMemory>>>;
export type PutMemoryMutationBody = BodyType<PutMemoryBody>;
export type PutMemoryMutationError = ErrorType<void>;
/**
 * @summary State a preference or decision (replaces what the key held)
 */
export declare const usePutMemory: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof putMemory>>, TError, {
        scope: "categorization" | "spending" | "debt" | "general";
        key: string;
        data: BodyType<PutMemoryBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof putMemory>>, TError, {
    scope: "categorization" | "spending" | "debt" | "general";
    key: string;
    data: BodyType<PutMemoryBody>;
}, TContext>;
/**
 * @summary Forget one memory (it leaves every list and every prompt)
 */
export declare const getDeleteMemoryUrl: (id: string) => string;
export declare const deleteMemory: (id: string, options?: RequestInit) => Promise<void>;
export declare const getDeleteMemoryMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteMemory>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteMemory>>, TError, {
    id: string;
}, TContext>;
export type DeleteMemoryMutationResult = NonNullable<Awaited<ReturnType<typeof deleteMemory>>>;
export type DeleteMemoryMutationError = ErrorType<void>;
/**
 * @summary Forget one memory (it leaves every list and every prompt)
 */
export declare const useDeleteMemory: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteMemory>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteMemory>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary The wish list, with each item's waiting period
 */
export declare const getListWishlistUrl: () => string;
export declare const listWishlist: (options?: RequestInit) => Promise<WishlistList>;
export declare const getListWishlistQueryKey: () => readonly ["/api/wishlist"];
export declare const getListWishlistQueryOptions: <TData = Awaited<ReturnType<typeof listWishlist>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listWishlist>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listWishlist>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListWishlistQueryResult = NonNullable<Awaited<ReturnType<typeof listWishlist>>>;
export type ListWishlistQueryError = ErrorType<unknown>;
/**
 * @summary The wish list, with each item's waiting period
 */
export declare function useListWishlist<TData = Awaited<ReturnType<typeof listWishlist>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listWishlist>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Add something to the wish list (starts a waiting period)
 */
export declare const getCreateWishlistItemUrl: () => string;
export declare const createWishlistItem: (createWishlistItemBody: CreateWishlistItemBody, options?: RequestInit) => Promise<WishlistItem>;
export declare const getCreateWishlistItemMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createWishlistItem>>, TError, {
        data: BodyType<CreateWishlistItemBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createWishlistItem>>, TError, {
    data: BodyType<CreateWishlistItemBody>;
}, TContext>;
export type CreateWishlistItemMutationResult = NonNullable<Awaited<ReturnType<typeof createWishlistItem>>>;
export type CreateWishlistItemMutationBody = BodyType<CreateWishlistItemBody>;
export type CreateWishlistItemMutationError = ErrorType<void>;
/**
 * @summary Add something to the wish list (starts a waiting period)
 */
export declare const useCreateWishlistItem: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createWishlistItem>>, TError, {
        data: BodyType<CreateWishlistItemBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createWishlistItem>>, TError, {
    data: BodyType<CreateWishlistItemBody>;
}, TContext>;
/**
 * @summary Edit an item or decide it (a yes waits out the waiting period)
 */
export declare const getUpdateWishlistItemUrl: (id: string) => string;
export declare const updateWishlistItem: (id: string, updateWishlistItemBody: UpdateWishlistItemBody, options?: RequestInit) => Promise<WishlistItem>;
export declare const getUpdateWishlistItemMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateWishlistItem>>, TError, {
        id: string;
        data: BodyType<UpdateWishlistItemBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateWishlistItem>>, TError, {
    id: string;
    data: BodyType<UpdateWishlistItemBody>;
}, TContext>;
export type UpdateWishlistItemMutationResult = NonNullable<Awaited<ReturnType<typeof updateWishlistItem>>>;
export type UpdateWishlistItemMutationBody = BodyType<UpdateWishlistItemBody>;
export type UpdateWishlistItemMutationError = ErrorType<void>;
/**
 * @summary Edit an item or decide it (a yes waits out the waiting period)
 */
export declare const useUpdateWishlistItem: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateWishlistItem>>, TError, {
        id: string;
        data: BodyType<UpdateWishlistItemBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateWishlistItem>>, TError, {
    id: string;
    data: BodyType<UpdateWishlistItemBody>;
}, TContext>;
/**
 * The nightly wishlist.evaluate job's work for one item: evaluateAfford with the item's amount (and category) today, stored in the item's last_evaluation.
 * @summary Evaluate one wish-list item now, as if bought today, and store the answer
 */
export declare const getEvaluateWishlistItemUrl: (id: string) => string;
export declare const evaluateWishlistItem: (id: string, options?: RequestInit) => Promise<WishlistEvaluationResult>;
export declare const getEvaluateWishlistItemMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof evaluateWishlistItem>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof evaluateWishlistItem>>, TError, {
    id: string;
}, TContext>;
export type EvaluateWishlistItemMutationResult = NonNullable<Awaited<ReturnType<typeof evaluateWishlistItem>>>;
export type EvaluateWishlistItemMutationError = ErrorType<void>;
/**
 * @summary Evaluate one wish-list item now, as if bought today, and store the answer
 */
export declare const useEvaluateWishlistItem: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof evaluateWishlistItem>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof evaluateWishlistItem>>, TError, {
    id: string;
}, TContext>;
/**
 * @summary This month's AI cost, calls, caps and the latest runs
 */
export declare const getGetAiUsageSummaryUrl: () => string;
export declare const getAiUsageSummary: (options?: RequestInit) => Promise<AiUsageSummary>;
export declare const getGetAiUsageSummaryQueryKey: () => readonly ["/api/ai/usage/summary"];
export declare const getGetAiUsageSummaryQueryOptions: <TData = Awaited<ReturnType<typeof getAiUsageSummary>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAiUsageSummary>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof getAiUsageSummary>>, TError, TData> & {
    queryKey: QueryKey;
};
export type GetAiUsageSummaryQueryResult = NonNullable<Awaited<ReturnType<typeof getAiUsageSummary>>>;
export type GetAiUsageSummaryQueryError = ErrorType<unknown>;
/**
 * @summary This month's AI cost, calls, caps and the latest runs
 */
export declare function useGetAiUsageSummary<TData = Awaited<ReturnType<typeof getAiUsageSummary>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof getAiUsageSummary>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Owner sets the monthly caps and the pause
 */
export declare const getUpdateAiBudgetUrl: () => string;
export declare const updateAiBudget: (updateAiBudgetBody: UpdateAiBudgetBody, options?: RequestInit) => Promise<AiBudget>;
export declare const getUpdateAiBudgetMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateAiBudget>>, TError, {
        data: BodyType<UpdateAiBudgetBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateAiBudget>>, TError, {
    data: BodyType<UpdateAiBudgetBody>;
}, TContext>;
export type UpdateAiBudgetMutationResult = NonNullable<Awaited<ReturnType<typeof updateAiBudget>>>;
export type UpdateAiBudgetMutationBody = BodyType<UpdateAiBudgetBody>;
export type UpdateAiBudgetMutationError = ErrorType<void>;
/**
 * @summary Owner sets the monthly caps and the pause
 */
export declare const useUpdateAiBudget: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateAiBudget>>, TError, {
        data: BodyType<UpdateAiBudgetBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateAiBudget>>, TError, {
    data: BodyType<UpdateAiBudgetBody>;
}, TContext>;
/**
 * (PR-C) A goal's current amount is the backing savings account's balance when an account backs it (null until that balance is known), else the amount the household typed. monthsToTargetLow/High are a range at the contribution rate, never a date promise. Archived goals are left out unless include=archived. A buffer goal's target sits beside the cash buffer; it never changes it. Read-only.
 * @summary The household's goals with progress, the money they hold back in checking, and the cash buffer beside them
 */
export declare const getListGoalsUrl: (params?: ListGoalsParams) => string;
export declare const listGoals: (params?: ListGoalsParams, options?: RequestInit) => Promise<GoalList>;
export declare const getListGoalsQueryKey: (params?: ListGoalsParams) => readonly ["/api/goals", ...ListGoalsParams[]];
export declare const getListGoalsQueryOptions: <TData = Awaited<ReturnType<typeof listGoals>>, TError = ErrorType<unknown>>(params?: ListGoalsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listGoals>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listGoals>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListGoalsQueryResult = NonNullable<Awaited<ReturnType<typeof listGoals>>>;
export type ListGoalsQueryError = ErrorType<unknown>;
/**
 * @summary The household's goals with progress, the money they hold back in checking, and the cash buffer beside them
 */
export declare function useListGoals<TData = Awaited<ReturnType<typeof listGoals>>, TError = ErrorType<unknown>>(params?: ListGoalsParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listGoals>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * @summary Add a goal
 */
export declare const getCreateGoalUrl: () => string;
export declare const createGoal: (goalCreate: GoalCreate, options?: RequestInit) => Promise<Goal>;
export declare const getCreateGoalMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createGoal>>, TError, {
        data: BodyType<GoalCreate>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createGoal>>, TError, {
    data: BodyType<GoalCreate>;
}, TContext>;
export type CreateGoalMutationResult = NonNullable<Awaited<ReturnType<typeof createGoal>>>;
export type CreateGoalMutationBody = BodyType<GoalCreate>;
export type CreateGoalMutationError = ErrorType<void>;
/**
 * @summary Add a goal
 */
export declare const useCreateGoal: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createGoal>>, TError, {
        data: BodyType<GoalCreate>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createGoal>>, TError, {
    data: BodyType<GoalCreate>;
}, TContext>;
/**
 * @summary Edit a goal
 */
export declare const getUpdateGoalUrl: (id: string) => string;
export declare const updateGoal: (id: string, goalUpdate: GoalUpdate, options?: RequestInit) => Promise<Goal>;
export declare const getUpdateGoalMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateGoal>>, TError, {
        id: string;
        data: BodyType<GoalUpdate>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof updateGoal>>, TError, {
    id: string;
    data: BodyType<GoalUpdate>;
}, TContext>;
export type UpdateGoalMutationResult = NonNullable<Awaited<ReturnType<typeof updateGoal>>>;
export type UpdateGoalMutationBody = BodyType<GoalUpdate>;
export type UpdateGoalMutationError = ErrorType<void>;
/**
 * @summary Edit a goal
 */
export declare const useUpdateGoal: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof updateGoal>>, TError, {
        id: string;
        data: BodyType<GoalUpdate>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof updateGoal>>, TError, {
    id: string;
    data: BodyType<GoalUpdate>;
}, TContext>;
/**
 * @summary Remove a goal (archived, not deleted, when it holds money back in checking)
 */
export declare const getDeleteGoalUrl: (id: string) => string;
export declare const deleteGoal: (id: string, options?: RequestInit) => Promise<GoalDeleteResult>;
export declare const getDeleteGoalMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteGoal>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof deleteGoal>>, TError, {
    id: string;
}, TContext>;
export type DeleteGoalMutationResult = NonNullable<Awaited<ReturnType<typeof deleteGoal>>>;
export type DeleteGoalMutationError = ErrorType<void>;
/**
 * @summary Remove a goal (archived, not deleted, when it holds money back in checking)
 */
export declare const useDeleteGoal: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof deleteGoal>>, TError, {
        id: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof deleteGoal>>, TError, {
    id: string;
}, TContext>;
/**
 * (SAVINGS) Every change to the goal's held balance: a paycheck credit, a spend from it, a correction. Undone moves stay listed with `undoneAt`. At most `limit` (default 50, max 200).
 * @summary The goal's held-balance history, newest first (bounded)
 */
export declare const getListGoalMovesUrl: (id: string, params?: ListGoalMovesParams) => string;
export declare const listGoalMoves: (id: string, params?: ListGoalMovesParams, options?: RequestInit) => Promise<GoalMoveList>;
export declare const getListGoalMovesQueryKey: (id: string, params?: ListGoalMovesParams) => readonly [`/api/goals/${string}/moves`, ...ListGoalMovesParams[]];
export declare const getListGoalMovesQueryOptions: <TData = Awaited<ReturnType<typeof listGoalMoves>>, TError = ErrorType<void>>(id: string, params?: ListGoalMovesParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listGoalMoves>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listGoalMoves>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListGoalMovesQueryResult = NonNullable<Awaited<ReturnType<typeof listGoalMoves>>>;
export type ListGoalMovesQueryError = ErrorType<void>;
/**
 * @summary The goal's held-balance history, newest first (bounded)
 */
export declare function useListGoalMoves<TData = Awaited<ReturnType<typeof listGoalMoves>>, TError = ErrorType<void>>(id: string, params?: ListGoalMovesParams, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listGoalMoves>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (SAVINGS) Money-out rows on the household's checking account, pending or posted, that no live spend of this goal already uses. At most 50, filtered in SQL.
 * @summary Recent checking charges that could be paid from the goal (bounded, newest first)
 */
export declare const getListGoalSpendCandidatesUrl: (id: string) => string;
export declare const listGoalSpendCandidates: (id: string, options?: RequestInit) => Promise<GoalSpendCandidateList>;
export declare const getListGoalSpendCandidatesQueryKey: (id: string) => readonly [`/api/goals/${string}/spend-candidates`];
export declare const getListGoalSpendCandidatesQueryOptions: <TData = Awaited<ReturnType<typeof listGoalSpendCandidates>>, TError = ErrorType<void>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listGoalSpendCandidates>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof listGoalSpendCandidates>>, TError, TData> & {
    queryKey: QueryKey;
};
export type ListGoalSpendCandidatesQueryResult = NonNullable<Awaited<ReturnType<typeof listGoalSpendCandidates>>>;
export type ListGoalSpendCandidatesQueryError = ErrorType<void>;
/**
 * @summary Recent checking charges that could be paid from the goal (bounded, newest first)
 */
export declare function useListGoalSpendCandidates<TData = Awaited<ReturnType<typeof listGoalSpendCandidates>>, TError = ErrorType<void>>(id: string, options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof listGoalSpendCandidates>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
/**
 * (SAVINGS) The held balance drops by `amount` (default the charge's amount; never more than the charge or than what is held), which restores spendable cash by the same amount. The only way held money returns to the forecast, besides a correction (`adjustGoal`).
 * @summary Pay a charge that already left checking from the goal's held money
 */
export declare const getSpendFromGoalUrl: (id: string) => string;
export declare const spendFromGoal: (id: string, goalSpendBody: GoalSpendBody, options?: RequestInit) => Promise<GoalMoveResult>;
export declare const getSpendFromGoalMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof spendFromGoal>>, TError, {
        id: string;
        data: BodyType<GoalSpendBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof spendFromGoal>>, TError, {
    id: string;
    data: BodyType<GoalSpendBody>;
}, TContext>;
export type SpendFromGoalMutationResult = NonNullable<Awaited<ReturnType<typeof spendFromGoal>>>;
export type SpendFromGoalMutationBody = BodyType<GoalSpendBody>;
export type SpendFromGoalMutationError = ErrorType<void>;
/**
 * @summary Pay a charge that already left checking from the goal's held money
 */
export declare const useSpendFromGoal: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof spendFromGoal>>, TError, {
        id: string;
        data: BodyType<GoalSpendBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof spendFromGoal>>, TError, {
    id: string;
    data: BodyType<GoalSpendBody>;
}, TContext>;
/**
 * @summary Correct the goal's held balance by a signed amount, with a reason
 */
export declare const getAdjustGoalUrl: (id: string) => string;
export declare const adjustGoal: (id: string, goalAdjustBody: GoalAdjustBody, options?: RequestInit) => Promise<GoalMoveResult>;
export declare const getAdjustGoalMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof adjustGoal>>, TError, {
        id: string;
        data: BodyType<GoalAdjustBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof adjustGoal>>, TError, {
    id: string;
    data: BodyType<GoalAdjustBody>;
}, TContext>;
export type AdjustGoalMutationResult = NonNullable<Awaited<ReturnType<typeof adjustGoal>>>;
export type AdjustGoalMutationBody = BodyType<GoalAdjustBody>;
export type AdjustGoalMutationError = ErrorType<void>;
/**
 * @summary Correct the goal's held balance by a signed amount, with a reason
 */
export declare const useAdjustGoal: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof adjustGoal>>, TError, {
        id: string;
        data: BodyType<GoalAdjustBody>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof adjustGoal>>, TError, {
    id: string;
    data: BodyType<GoalAdjustBody>;
}, TContext>;
/**
 * (SAVINGS) Reverses the move's amount and marks it undone. An undone paycheck credit is never credited again.
 * @summary Undo one move of the held balance
 */
export declare const getUndoGoalMoveUrl: (id: string, moveId: string) => string;
export declare const undoGoalMove: (id: string, moveId: string, options?: RequestInit) => Promise<GoalMoveResult>;
export declare const getUndoGoalMoveMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoGoalMove>>, TError, {
        id: string;
        moveId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof undoGoalMove>>, TError, {
    id: string;
    moveId: string;
}, TContext>;
export type UndoGoalMoveMutationResult = NonNullable<Awaited<ReturnType<typeof undoGoalMove>>>;
export type UndoGoalMoveMutationError = ErrorType<void>;
/**
 * @summary Undo one move of the held balance
 */
export declare const useUndoGoalMove: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof undoGoalMove>>, TError, {
        id: string;
        moveId: string;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof undoGoalMove>>, TError, {
    id: string;
    moveId: string;
}, TContext>;
export {};
//# sourceMappingURL=api.d.ts.map