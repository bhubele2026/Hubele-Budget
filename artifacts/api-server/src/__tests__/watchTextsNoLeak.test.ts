import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// (Watch W2) A phone number or a greeting never reaches a log line or an error message. This reads the source of
// every file the Watch's texts live in and checks each logger call (and each thrown Error) for those names.

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, "..");
const FILES = [
  ...readdirSync(path.join(SRC, "lib/watch")).map((f) => path.join("lib/watch", f)),
  "routes/watchTexts.ts",
  "jobs/handlers/watchMorning.ts",
  "lib/sms/inbound.ts",
  "lib/sms/send.ts",
  "monitor/run.ts",
];
const FORBIDDEN = /\b(phone|phoneE164|toE164|to_e164|fromE164|greeting|senderName|body|text|code|devCode)\b/;

/** Every `logger.x(...)` and `new Error(...)` call's argument text, parentheses balanced. */
function callsIn(src: string): string[] {
  const out: string[] = [];
  const re = /(logger\.(?:trace|debug|info|warn|error|fatal)|new Error|console\.\w+)\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < src.length && depth > 0) {
      const c = src[i]!;
      if (c === "(") depth++;
      else if (c === ")") depth--;
      i++;
    }
    out.push(src.slice(re.lastIndex, i - 1));
  }
  return out;
}

describe("no log line or error carries a phone number, a greeting or a message body", () => {
  it("covers the files the texts live in", () => {
    expect(FILES.length).toBeGreaterThan(8);
  });
  for (const file of FILES) {
    it(file, () => {
      const src = readFileSync(path.join(SRC, file), "utf8");
      for (const call of callsIn(src)) {
        // A phone is logged only as `phoneRef(...)` (a short hash); strip those, then drop the quoted wording (the words of a log message are ours), then look for the names.
        const cleaned = call.replace(/phoneRef\([^)]*\)/g, "REF").replace(/"(?:[^"\\]|\\.)*"/g, '""');
        // Inbound/send keep their long-standing scrubbed forms: only fail on the Watch's own names or a raw value.
        expect(cleaned, `${file}: ${call}`).not.toMatch(/\b(phone|phoneE164|toE164|fromE164|greeting|senderName|devCode)\b/);
        if (!file.endsWith("send.ts") && !file.endsWith("inbound.ts")) expect(cleaned, `${file}: ${call}`).not.toMatch(FORBIDDEN);
      }
    });
  }
});
