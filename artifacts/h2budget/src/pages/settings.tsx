import { useEffect } from "react";
import { useSearch } from "wouter";
import { useGetSettings } from "@workspace/api-client-react";
import { PageSkeleton } from "@/components/page-skeleton";
import { OwnerInvitationsSection } from "@/components/owner-invitations";
import { BanksCard } from "./settings/BanksCard";
import { MoneyCard } from "./settings/MoneyCard";
import { TextsCard } from "./settings/TextsCard";
import { AppearanceCard, DataCard } from "./settings/DataCard";
import { partOf } from "./settings/settingsTabList";

/**
 * ⭐ SETTINGS (Stage 8): one page, no tabs (mockup 12). Left: Banks, Household, Appearance, Data (with
 * What's new and Privacy). Right: Money, Texts. The parts are separate files; each keeps the hooks and confirms the old tabs had.
 * An old `/settings?tab=…` link lands here scrolled to the part that replaced the tab (`settingsTabList.partOf`).
 */
export default function SettingsPage() {
  const { data: settings, isLoading } = useGetSettings();
  const search = useSearch();
  const part = partOf(search);

  useEffect(() => {
    if (!part || (isLoading && !settings)) return;
    const t = window.setTimeout(() => {
      document.getElementById(`settings-part-${part}`)?.scrollIntoView({ block: "start" });
    }, 60);
    return () => window.clearTimeout(t);
  }, [part, isLoading, settings]);

  // Stale-while-revalidate: skeleton only on a genuine cold load.
  if (isLoading && !settings) return <PageSkeleton />;

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]" data-testid="settings-page">
      <h1 className="sr-only">Settings</h1>
      <div className="min-w-0 space-y-4">
        <div id="settings-part-banks" className="scroll-mt-4">
          <BanksCard />
        </div>
        <div id="settings-part-household" className="scroll-mt-4">
          <OwnerInvitationsSection />
        </div>
        <div id="settings-part-appearance" className="scroll-mt-4">
          <AppearanceCard />
        </div>
        <div id="settings-part-data" className="scroll-mt-4">
          <DataCard />
        </div>
      </div>
      <div className="min-w-0 space-y-4">
        <div id="settings-part-money" className="scroll-mt-4">
          <MoneyCard />
        </div>
        <div id="settings-part-texts" className="scroll-mt-4">
          <TextsCard />
        </div>
      </div>
    </div>
  );
}
