/**
 * (C12) Settings' tab list, on its own so the shell can list the sub-pages in
 * the drawer and in More without pulling the tabs' lazy importers (which stay
 * in `settingsTabs.ts`) into the landing chunk: Rollup keeps a module whole,
 * so importing anything from `settingsTabs.ts` would bring all of it.
 * The tab rides the query string; see `settingsTabs.ts`.
 */
export type SettingsTab =
  | "banks"
  | "household"
  | "data"
  | "automation"
  | "morning-text"
  | "ai"
  | "memory"
  | "privacy";

export const SETTINGS_TABS: ReadonlyArray<{ key: SettingsTab; label: string }> = [
  { key: "banks", label: "Banks" },
  { key: "household", label: "Household" },
  { key: "data", label: "Data" },
  { key: "automation", label: "Automation" },
  { key: "morning-text", label: "Morning text" },
  { key: "ai", label: "AI cost" },
  { key: "memory", label: "Memory" },
  { key: "privacy", label: "Privacy" },
];

const KEYS = new Set<string>(SETTINGS_TABS.map((t) => t.key));

/** The tab a query string asks for; Banks for none or an unknown one. */
export function tabOf(search: string): SettingsTab {
  const raw = new URLSearchParams(search).get("tab");
  return raw && KEYS.has(raw) ? (raw as SettingsTab) : "banks";
}

/** The link to a tab. Banks is plain `/settings`, as every old link already says. */
export function tabHref(tab: SettingsTab): string {
  return tab === "banks" ? "/settings" : `/settings?tab=${tab}`;
}

/**
 * Stage 8: Settings is one page with no tabs, so an old `?tab=` link lands on `/settings` scrolled to the part that
 * took the tab's place. A tab whose part left the page (Morning text, AI cost, Memory: Stage 12 sunset list) has no
 * part and opens at the top. Banks, with no `tab`, also opens at the top.
 */
export type SettingsPart = "banks" | "household" | "money" | "appearance" | "data" | "whats-new" | "privacy";
const PART_OF_TAB: Partial<Record<SettingsTab, SettingsPart>> = {
  household: "household",
  data: "data",
  automation: "money",
  privacy: "privacy",
};
export function partOf(search: string): SettingsPart | null {
  const raw = new URLSearchParams(search).get("tab");
  if (!raw || !KEYS.has(raw)) return null;
  if (raw === "banks") return null;
  return PART_OF_TAB[raw as SettingsTab] ?? null;
}
