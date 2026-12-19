import { Router, type IRouter } from "express";
import healthRouter from "./health";
import dashboardRouter from "./dashboard";
import transactionsRouter from "./transactions";
import transactionsLedgerRouter from "./transactionsLedger";
import debtsRouter from "./debts";
import recurringRouter from "./recurring";
import budgetRouter from "./budget";
import mappingRouter from "./mapping";
import settingsRouter from "./settings";
import importRouter from "./import";
import forecastRouter from "./forecast";
import weeklySettlementsRouter from "./weeklySettlements";
import avalancheRouter from "./avalanche";
import plaidRouter from "./plaid";
import billsRouter from "./bills";
import meRouter from "./me";
import invitationsRouter from "./invitations";
import membersRouter from "./members";
import amexRouter from "./amex";
import reportsRouter from "./reports";
import spineRouter from "./spine";
import bankBalanceExplainRouter from "./bankBalanceExplain";
import bankingCheckExplainRouter from "./bankingCheckExplain";
import opsRouter from "./ops";
import agentRouter from "./agent";
import smsRouter from "./sms";
import debtPlanRouter from "./debtPlan";
import metricsRouter from "./metrics";
import categorizationRouter from "./categorization";
import categorizationSettingsRouter from "./categorizationSettings";
import learnedRulesRouter from "./learnedRules";
import goalsRouter from "./goals";
import bankingRouter from "./banking";
import reviewProposalsRouter from "./reviewProposals";
import watchTextsRouter from "./watchTexts";
import whatsNewRouter from "./whatsNew";
import watchAskRouter from "./watchAsk";
import { ledgerWriteFence } from "../middlewares/ledgerWriteFence";

const router: IRouter = Router();

// (P2) A write moves the forecast ledger's write generation, so no read that
// starts after it joins a build from before it (lib/ledgerShare.ts).
router.use(ledgerWriteFence);
router.use(healthRouter);
router.use(dashboardRouter);
router.use(transactionsRouter);
router.use(transactionsLedgerRouter);
router.use(debtsRouter);
router.use(recurringRouter);
router.use(budgetRouter);
router.use(mappingRouter);
router.use(settingsRouter);
router.use(importRouter);
router.use(forecastRouter);
router.use(weeklySettlementsRouter);
router.use(avalancheRouter);
router.use(plaidRouter);
router.use(billsRouter);
router.use(meRouter);
router.use(invitationsRouter);
router.use(membersRouter);
router.use(amexRouter);
router.use(reportsRouter);
router.use(bankBalanceExplainRouter);
// (T2) "Review difference": the last balance check, explained. Read-only.
router.use(bankingCheckExplainRouter);
router.use(spineRouter);
router.use(opsRouter);
router.use(agentRouter);
router.use(smsRouter);
router.use(debtPlanRouter);
router.use(metricsRouter);
router.use(categorizationRouter);
router.use(categorizationSettingsRouter);
router.use(learnedRulesRouter);
router.use(goalsRouter);
router.use(bankingRouter);
router.use(reviewProposalsRouter);
// (WN) What's new: "I've read this", per person. Moves no money.
router.use(whatsNewRouter);
<<<<<<< HEAD
// (Watch W2) The Watch's texts: my settings, my number, the owner's greetings, the morning read.
router.use(watchTextsRouter);
=======
router.use(watchAskRouter);
>>>>>>> f5ab0695 (Watch W5: Ask module (read-only tools, figure guard, fixed answerer, route))

export default router;
