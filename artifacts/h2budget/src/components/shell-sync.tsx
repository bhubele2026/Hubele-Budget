import { SyncButton } from "@/components/sync-button";
import { CardNameSync } from "@/components/card-name-sync";

/**
 * The one Sync, in the thin tab row (`layout.tsx`): `Synced 9:06 AM` and `Sync`.
 * Its own chunk, loaded after first paint: the sync hook and the reconnect
 * popover must not ride the landing path.
 */
export default function ShellSync() {
  return (
    <>
      <CardNameSync />
      <SyncButton row />
    </>
  );
}
