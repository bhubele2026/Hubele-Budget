import { and, desc, eq } from "drizzle-orm";
import { agentConversationsTable, agentMessagesTable, db } from "@workspace/db";

// (W5) The Ask history sits in the conversation tables that were waiting for it:
// one conversation per person per household (titled "ask"), a `user` message for
// the question and an `assistant` message for the answer. Nothing else reads it.

export const ASK_TITLE = "ask";
export const HISTORY_LIMIT = 20;

export interface AskHistoryItem {
  id: string;
  question: string;
  answer: string;
  mode: "ai" | "fixed";
  capped: boolean;
  channel: "app" | "sms";
  createdAt: string;
}

async function conversationOf(householdId: string, userId: string): Promise<string> {
  const [existing] = await db
    .select({ id: agentConversationsTable.id })
    .from(agentConversationsTable)
    .where(and(eq(agentConversationsTable.householdId, householdId), eq(agentConversationsTable.userId, userId), eq(agentConversationsTable.title, ASK_TITLE)))
    .orderBy(desc(agentConversationsTable.createdAt))
    .limit(1);
  if (existing) return existing.id;
  const [made] = await db
    .insert(agentConversationsTable)
    .values({ householdId, userId, title: ASK_TITLE })
    .returning({ id: agentConversationsTable.id });
  return made!.id;
}

export async function recordAsk(args: {
  householdId: string;
  userId: string;
  runId: string | null;
  question: string;
  answer: string;
  mode: "ai" | "fixed";
  capped: boolean;
  channel: "app" | "sms";
  toolsUsed: string[];
}): Promise<void> {
  const conversationId = await conversationOf(args.householdId, args.userId);
  await db.insert(agentMessagesTable).values({ conversationId, role: "user", content: { text: args.question, channel: args.channel }, runId: args.runId });
  await db.insert(agentMessagesTable).values({
    conversationId,
    role: "assistant",
    content: { text: args.answer, question: args.question, mode: args.mode, capped: args.capped, channel: args.channel, tools: args.toolsUsed },
    runId: args.runId,
  });
  await db.update(agentConversationsTable).set({ lastMessageAt: new Date() }).where(eq(agentConversationsTable.id, conversationId));
}

/** This person's last questions and answers in this household, newest first. */
export async function askHistory(householdId: string, userId: string, limit = HISTORY_LIMIT): Promise<AskHistoryItem[]> {
  const rows = await db
    .select({ id: agentMessagesTable.id, content: agentMessagesTable.content, createdAt: agentMessagesTable.createdAt })
    .from(agentMessagesTable)
    .innerJoin(agentConversationsTable, eq(agentConversationsTable.id, agentMessagesTable.conversationId))
    .where(
      and(
        eq(agentConversationsTable.householdId, householdId),
        eq(agentConversationsTable.userId, userId),
        eq(agentConversationsTable.title, ASK_TITLE),
        eq(agentMessagesTable.role, "assistant"),
      ),
    )
    .orderBy(desc(agentMessagesTable.createdAt), desc(agentMessagesTable.id))
    .limit(Math.min(limit, HISTORY_LIMIT));
  return rows.map((r) => {
    const c = r.content as { text?: string; question?: string; mode?: string; capped?: boolean; channel?: string };
    return {
      id: r.id,
      question: c.question ?? "",
      answer: c.text ?? "",
      mode: c.mode === "ai" ? "ai" : "fixed",
      capped: c.capped === true,
      channel: c.channel === "sms" ? "sms" : "app",
      createdAt: r.createdAt.toISOString(),
    };
  });
}
