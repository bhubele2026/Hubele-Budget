import { eq, sql } from "drizzle-orm";
import { agentRunsTable, aiUsageTable, db, householdsTable } from "@workspace/db";
import { logger, scrubbedErr } from "../../lib/logger";
import { assertBudget } from "../../ai/budget";
import { getProvider, isAiEnabled } from "../../ai/client";
import { getTaskConfig, type AiTask } from "../../ai/config";
import { classifyError } from "../../ai/errors";
import { costUsd } from "../../ai/prices";
import { resolvePrompt } from "../../ai/prompts";
import type { AskPromptInput } from "../../ai/prompts/chat.v2";
import { ref } from "../../ai/redact";
import { AiFailure } from "../../ai/types";
import { recordUsage, type AiUsageStatus } from "../../ai/usage";
import type { ToolLoopResponse } from "../../ai/provider";
import { answerFixed, FIXED_FALLBACK, UNRELIABLE } from "./fixed";
import type { Money, ToolOut } from "./figures";
import type { ToolGate } from "./tools";
import { checkAnswer, knownOf } from "./guard";
import { callsToday, getBudgetState } from "../../ai/budget";
import { recordAsk } from "./history";
import { makeAskTools, type AskContext } from "./tools";
import { answerBreachesBoundary, isConsultQuestion, ONE_PAYMENT_LINE, REFUSAL_LINE } from "../consult/detect";

// (W5) ANSWER ONE QUESTION. Two ways to answer, one result shape:
//   AI on (and under the caps): a bounded tool loop; the model reads tool JSON
//     and writes a short answer; code checks every figure in it (guard.ts); one
//     retry says which figures were not found; a second failure falls back.
//   AI off, capped, failed, or unverified: the fixed-question answerer (fixed.ts).
// An answer with a figure no tool gave this turn is never returned.

export const QUESTION_MAX_CHARS = 300;
export const SMS_MAX_CHARS = 320;
export const APP_MAX_LINES = 6;
export const SMS_MAX_LINES = 3;
export const WALL_CLOCK_MS = 90_000;
export const CAPPED_TEXT =
  "H2's AI limit is reached for now. It can tell you now: what is left this week, what is over, bills, subscriptions, debt, cash.";

export type AskChannel = "app" | "sms";

export interface AskResult {
  answer: string;
  mode: "ai" | "fixed";
  figuresUsed: Money[];
  toolsUsed: string[];
  capped: boolean;
}

export interface AnswerQuestionArgs {
  householdId: string;
  userId: string;
  text: string;
  channel: AskChannel;
}

/** Cut an answer to the channel: whole lines first, then characters at a word boundary. Only removes text. */
export function shapeAnswer(text: string, channel: AskChannel): string {
  const maxLines = channel === "sms" ? SMS_MAX_LINES : APP_MAX_LINES;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 0)
    .slice(0, maxLines);
  let out = lines.join("\n");
  if (channel === "sms" && out.length > SMS_MAX_CHARS) {
    const cut = out.slice(0, SMS_MAX_CHARS - 3);
    const at = cut.lastIndexOf(" ");
    out = `${(at > 0 ? cut.slice(0, at) : cut).trimEnd()}...`;
  }
  return out;
}

/**
 * A text must carry no way off the page: a link, an email address, a phone number. The model never needs one, and
 * a number-looking token in a text is the cheapest place to hide a figure the guard did not see.
 */
export function smsUnsafe(text: string): boolean {
  const t = text.normalize("NFKC");
  return (
    /(?:https?|ftp|sms|tel|mailto):|www\./i.test(t) ||
    /[\w.+-]+@[\w-]+/.test(t) ||
    /\b[a-z0-9-]+\.(?:com|net|org|io|app|co|us|ly|me|info|biz|xyz|gl|to|link|ws)\b/i.test(t) ||
    ((t.replace(/\$\s?\d[\d,]*(?:\.\d+)?/g, "").replace(/\d{4}-\d{2}-\d{2}/g, "").match(/\+?\d[\d\s().-]{5,}\d/g) ?? []) as string[]).some((m) => m.replace(/\D/g, "").length >= 7)
  );
}

/** May one more model call run, given `pending` calls of this attempt that the usage table does not hold yet? */
export async function callAllowed(householdId: string, task: AiTask, pending: number): Promise<boolean> {
  try {
    await assertBudget(householdId, task);
    const cap = (await getBudgetState(householdId)).dailyCaps[task];
    if (cap !== undefined && (await callsToday(householdId, task)) + pending + 1 > cap) return false;
    return true;
  } catch {
    return false;
  }
}

const uniq = (xs: string[]): string[] => [...new Set(xs)];

async function closeRun(runId: string | null, status: "succeeded" | "failed" | "budget_exceeded", summary: string): Promise<void> {
  if (!runId) return;
  try {
    const [t] = await db
      .select({
        input: sql<number>`coalesce(sum(${aiUsageTable.inputTokens}), 0)::int`,
        output: sql<number>`coalesce(sum(${aiUsageTable.outputTokens}), 0)::int`,
        cost: sql<string>`coalesce(sum(${aiUsageTable.costUsd}), 0)::text`,
      })
      .from(aiUsageTable)
      .where(eq(aiUsageTable.runId, runId));
    await db
      .update(agentRunsTable)
      .set({ status, finishedAt: new Date(), inputTokens: t?.input ?? 0, outputTokens: t?.output ?? 0, costUsd: Number(t?.cost ?? 0).toFixed(6), summary: summary.slice(0, 300) })
      .where(eq(agentRunsTable.id, runId));
  } catch (err) {
    logger.warn({ err: scrubbedErr(err) }, "ask: could not close the run row");
  }
}

export async function answerQuestion(args: AnswerQuestionArgs): Promise<AskResult> {
  const { householdId, userId, channel } = args;
  const question = args.text.replace(/\s+/g, " ").trim().slice(0, QUESTION_MAX_CHARS);
  const task: AiTask = channel === "sms" ? "sms_question" : "chat";
  const hh = ref("household", householdId);

  const [h] = await db.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
  if (!h) throw new Error("household not found");
  const ctx: AskContext = { householdId, ownerUserId: h.owner, userId };

  let runId: string | null = null;
  try {
    const [run] = await db
      .insert(agentRunsTable)
      .values({ householdId, kind: task, trigger: channel === "sms" ? "sms" : "user", status: "running" })
      .returning({ id: agentRunsTable.id });
    runId = run!.id;
  } catch (err) {
    logger.warn({ err: scrubbedErr(err) }, "ask: could not open a run row");
  }

  let capped = false;
  let aiTried = false;
  let result: AskResult | null = null;
  const collected: ToolOut[] = [];
  const gate: ToolGate = { calls: 0 };

  // (W7) A consult question (afford, what-if, which debt first, the week review, a product) is answered by code alone.
  if (question.length > 0 && isAiEnabled() && !isConsultQuestion(question)) {
    const cfg = await getTaskConfig(task);
    const prompt = resolvePrompt(task);
    if (cfg.enabled && prompt) {
      let correction: AskPromptInput["correction"];
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          await assertBudget(householdId, task);
        } catch (err) {
          if (err instanceof AiFailure && err.kind === "budget_exceeded") {
            capped = true;
            await recordUsage({ householdId, task, model: cfg.model, promptVersion: prompt.PROMPT_VERSION, runId, costUsd: 0, status: "budget_exceeded" });
          } else {
            logger.warn({ ai: { task, household: hh, status: classifyError(err).kind } }, "ask: budget check failed");
          }
          break;
        }
        aiTried = true;
        const provider = getProvider();
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(new Error("wall-clock")), WALL_CLOCK_MS);
        const t0 = Date.now();
        const ledger = async (turns: ToolLoopResponse["turns"], demo: boolean, last: AiUsageStatus): Promise<void> => {
          for (let i = 0; i < turns.length; i++) {
            const turn = turns[i]!;
            await recordUsage({
              householdId,
              task,
              model: turn.model,
              promptVersion: prompt.PROMPT_VERSION,
              runId,
              usage: turn.usage,
              costUsd: demo ? 0 : costUsd(turn.model, turn.usage),
              latencyMs: i === turns.length - 1 ? Date.now() - t0 : null,
              status: i === turns.length - 1 ? last : "ok",
              requestId: turn.requestId,
            });
          }
        };
        let stoppedByBudget = false;
        // The cap is checked before EVERY model call, not once per attempt: each tool round is followed by another
        // call, and the calls of this attempt are not in the usage table yet, so they are counted here (one per tool run:
        // an upper bound when a round runs tools in parallel).
        gate.beforeCall = async (toolRuns) => {
          const ok = await callAllowed(householdId, task, toolRuns);
          if (!ok) {
            stoppedByBudget = true;
            ac.abort(new Error("budget"));
          }
          return ok;
        };
        let res: ToolLoopResponse;
        try {
          res = await provider.runTools({
            task,
            model: cfg.model,
            effort: cfg.effort,
            maxTokens: cfg.maxTokens,
            maxIterations: cfg.maxIterations,
            system: prompt.system,
            messages: prompt.build({ question, ...(correction ? { correction } : {}) }),
            tools: makeAskTools(ctx, collected, gate),
            signal: ac.signal,
          });
        } catch (err) {
          const f = classifyError(err);
          const kind = stoppedByBudget ? "ok" : ac.signal.aborted ? "timeout" : f.kind;
          const turns = (err as { turns?: ToolLoopResponse["turns"] } | null)?.turns ?? [];
          if (stoppedByBudget) {
            if (turns.length) await ledger(turns, provider.name === "fake", "ok");
            capped = true;
            await recordUsage({ householdId, task, model: cfg.model, promptVersion: prompt.PROMPT_VERSION, runId, costUsd: 0, status: "budget_exceeded" });
            break;
          }
          if (turns.length) await ledger(turns, provider.name === "fake", kind);
          else await recordUsage({ householdId, task, model: cfg.model, promptVersion: prompt.PROMPT_VERSION, runId, costUsd: null, latencyMs: Date.now() - t0, status: kind, requestId: f.requestId ?? null });
          logger.warn({ ai: { task, household: hh, status: kind, attempt } }, "ask: model call failed");
          break;
        } finally {
          clearTimeout(timer);
        }
        if (stoppedByBudget) {
          // The cap ran out mid-loop (a provider that does not throw on abort lands here): what the model wrote is not used.
          await ledger(res.turns, res.demo, "ok");
          capped = true;
          await recordUsage({ householdId, task, model: cfg.model, promptVersion: prompt.PROMPT_VERSION, runId, costUsd: 0, status: "budget_exceeded" });
          break;
        }
        const stop = res.stopReason;
        await ledger(res.turns, res.demo, stop === "refusal" ? "refusal" : stop === "max_tokens" ? "max_tokens" : "ok");
        if (stop !== "end_turn" || !res.text.trim()) {
          logger.warn({ ai: { task, household: hh, status: stop ?? "empty", attempt } }, "ask: no usable answer");
          break;
        }
        const shaped = shapeAnswer(res.text, channel);
        if (channel === "sms" && smsUnsafe(shaped)) {
          logger.warn({ ai: { task, household: hh, status: "sms_link", attempt } }, "ask: the text carries a link, address or phone number");
          break;
        }
        if (answerBreachesBoundary(shaped)) {
          // The model's answer reached an investment, a loan or card product, a transfer, rewards or a card to spend on:
          // code replaces it with the fixed refusal before it is shown or texted.
          logger.warn({ ai: { task, household: hh, attempt, status: "boundary" } }, "ask: the answer crossed the advice boundary; replaced");
          result = { answer: REFUSAL_LINE, mode: "fixed", figuresUsed: [], toolsUsed: [], capped: false };
          break;
        }
        const verdict = checkAnswer(shaped, knownOf(collected));
        logger.info({ ai: { task, household: hh, attempt, guard: verdict.ok ? "ok" : "failed", missing: verdict.missing.length, tools: collected.length } }, "ask: answer checked");
        if (verdict.ok) {
          result = { answer: shaped, mode: "ai", figuresUsed: verdict.used, toolsUsed: uniq(collected.map((o) => o.tool)), capped: false };
          break;
        }
        correction = { previousAnswer: shaped, missing: verdict.missing };
      }
    }
  }

  if (!result) {
    const fixed = question.length > 0 ? await answerFixed(ctx, question).catch((err) => {
      logger.warn({ err: scrubbedErr(err) }, "ask: the fixed answerer failed");
      return null;
    }) : null;
    if (fixed) {
      const shaped = shapeAnswer(fixed.answer, channel);
      // The one fixed sentence that says "one payment" carries no figure; the guard would read its "one" as a count.
      const verdict = checkAnswer(shaped.replace(ONE_PAYMENT_LINE, "").trim(), knownOf(fixed.outs, fixed.userNames ?? []));
      result = verdict.ok && !(channel === "sms" && smsUnsafe(shaped))
        ? { answer: shaped, mode: "fixed", figuresUsed: verdict.used, toolsUsed: uniq(fixed.tools), capped }
        : { answer: UNRELIABLE, mode: "fixed", figuresUsed: [], toolsUsed: [], capped };
    } else {
      result = {
        answer: capped ? CAPPED_TEXT : aiTried ? UNRELIABLE : FIXED_FALLBACK,
        mode: "fixed",
        figuresUsed: [],
        toolsUsed: [],
        capped,
      };
    }
  }

  try {
    await recordAsk({ householdId, userId, runId, question, answer: result.answer, mode: result.mode, capped: result.capped, channel, toolsUsed: result.toolsUsed });
  } catch (err) {
    logger.warn({ err: scrubbedErr(err) }, "ask: could not store the question");
  }
  await closeRun(runId, capped ? "budget_exceeded" : "succeeded", `${task}: ${result.mode}${result.capped ? " (capped)" : ""}, ${result.toolsUsed.length} tools (${result.toolsUsed.join(", ")})`);
  logger.info({ ai: { task, household: hh, mode: result.mode, capped: result.capped, tools: result.toolsUsed.length, figures: result.figuresUsed.length } }, "ask: answered");
  return result;
}
