import { Router, type IRouter } from "express";
import { AskWatchBody } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { answerQuestion } from "../watch/ask/answer";
import { askHistory } from "../watch/ask/history";

// (W5) Ask H2: a question about the household's own money. Read-only: the
// answer comes from tools scoped to the caller's household, checked by code
// (watch/ask/guard.ts). Works with AI off (fixed answers).

const router: IRouter = Router();

/** One question per person per 3 seconds. In-process: a restart forgets it, which only ever lets one extra question in. */
export const ASK_GAP_MS = 3000;
const lastAsk = new Map<string, number>();
/** Tests only. */
export function _resetAskRateLimit(): void {
  lastAsk.clear();
}
function tooFast(userId: string, now: number): number {
  const prev = lastAsk.get(userId);
  if (prev !== undefined && now - prev < ASK_GAP_MS) return Math.ceil((ASK_GAP_MS - (now - prev)) / 1000);
  lastAsk.set(userId, now);
  if (lastAsk.size > 5000) for (const [k, t] of lastAsk) if (now - t > ASK_GAP_MS) lastAsk.delete(k);
  return 0;
}

router.post("/watch/ask", requireAuth, async (req, res): Promise<void> => {
  const parsed = AskWatchBody.safeParse(req.body);
  if (!parsed.success || parsed.data.question.trim().length === 0) {
    res.status(400).json({ error: "Ask a question of 1 to 300 characters" });
    return;
  }
  const wait = tooFast(req.actualUserId!, Date.now());
  if (wait > 0) {
    res.setHeader("Retry-After", String(wait));
    res.status(429).json({ error: "One question every few seconds" });
    return;
  }
  res.json(
    await answerQuestion({
      householdId: req.householdId!,
      userId: req.actualUserId!,
      text: parsed.data.question,
      channel: "app",
    }),
  );
});

router.get("/watch/ask/history", requireAuth, async (req, res): Promise<void> => {
  res.json({ items: await askHistory(req.householdId!, req.actualUserId!) });
});

export default router;
