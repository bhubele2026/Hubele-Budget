import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";

export const LOG_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers['set-cookie']",
  // (AI-0) Model inputs/outputs and phone traffic never reach the logs.
  // Log AI events under `ai.*` and SMS events under `sms.*` so these apply.
  "ai.description",
  "ai.text",
  "ai.body",
  "ai.messages",
  "ai.phone",
  "sms.to",
  "sms.body",
];

// A failed query's error carries the bound values: drizzle's DrizzleQueryError appends "\nparams: ..." to its message,
// and Postgres puts the failing row in `detail`. Phone numbers, text bodies, greetings and questions travel as bound
// values, so ONE serializer for every `{ err }` the API logs cuts the message at "\nparams:" and drops `params`,
// `detail`, `where` and `parameters`, down the whole `cause` chain.
const CUT_AT = "\nparams:";
const DROPPED = new Set(["params", "detail", "where", "parameters", "internalQuery"]);

function cutParams(text: unknown): unknown {
  if (typeof text !== "string") return text;
  const i = text.indexOf(CUT_AT);
  return i === -1 ? text : text.slice(0, i);
}

/** The stack starts with the message: cut the params text, but keep the frames that follow it. */
function cutStack(text: unknown): unknown {
  if (typeof text !== "string") return text;
  const i = text.indexOf(CUT_AT);
  if (i === -1) return text;
  const frames = text.indexOf("\n    at ", i);
  return frames === -1 ? text.slice(0, i) : text.slice(0, i) + text.slice(frames);
}

export function scrubbedErr(value: unknown, depth = 0): unknown {
  const base = pino.stdSerializers.err(value as Error) as unknown as Record<string, unknown>;
  if (!base || typeof base !== "object") return base;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base)) {
    if (DROPPED.has(k)) continue;
    out[k] = k === "message" ? cutParams(v) : k === "stack" ? cutStack(v) : v;
  }
  const cause = (value as { cause?: unknown } | null)?.cause;
  if (cause && typeof cause === "object" && depth < 4) out.cause = scrubbedErr(cause, depth + 1);
  else delete out.cause;
  return out;
}

export const logger = pino({
  serializers: { err: scrubbedErr },
  level: process.env.LOG_LEVEL ?? "info",
  redact: LOG_REDACT_PATHS,
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});
