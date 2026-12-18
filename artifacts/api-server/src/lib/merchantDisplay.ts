// A row's name on screen: the household's merchant alias, else the cleaned bank
// description. (Moved out of the retired period breakdown, Stage 12.)

import { eq } from "drizzle-orm";
import { db, merchantAliasesTable } from "@workspace/db";
import { cleanMerchant, merchantSignature } from "./merchantNameExtract";

export function displayNameOf(description: string, aliases: ReadonlyMap<string, string>): string {
  const sig = merchantSignature(description);
  const alias = sig ? aliases.get(sig) : undefined;
  return alias ?? cleanMerchant(description);
}

/** The household's merchant aliases, by signature. */
export async function loadMerchantAliases(householdId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ signature: merchantAliasesTable.signature, alias: merchantAliasesTable.alias })
    .from(merchantAliasesTable)
    .where(eq(merchantAliasesTable.householdId, householdId));
  return new Map(rows.map((a) => [a.signature, a.alias]));
}
