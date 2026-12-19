import { TxDrawer, type DrawerRow } from "@/pages/banking/TxDrawer";

/** One transaction in the existing row editor (a lazy chunk): for a figure that IS one row, such as a single charge. */
export default function TxSheet({ row, onClose }: { row: DrawerRow; onClose: () => void }) {
  return <TxDrawer row={row} onOpenChange={(o) => !o && onClose()} />;
}
