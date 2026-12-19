import { lazy, Suspense, useCallback, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DrawerRow } from "@/pages/banking/TxDrawer";
import type { RowsSource } from "./types";

/** The pop-up is its own chunk: nothing on the open path carries it. */
const loadPopup = () => import("./DetailsPopup");
const DetailsPopup = lazy(loadPopup);
const loadSheet = () => import("./TxSheet");
const TxSheet = lazy(loadSheet);

/**
 * ⭐ THE OPENER. A page calls `const details = useDetails()`, puts `{details.node}` once in its tree, and a figure
 * calls `details.open(source, trigger)`. `warm(source)` (hover or focus on the figure) fetches the pop-up's chunk and
 * its rows, so the click opens a full frame. The pop-up stays mounted after it closes (its leave animation runs, and
 * the next click on the same figure has its rows already), and focus goes back to the figure that opened it.
 */
export function useDetails(): {
  open: (source: RowsSource, trigger?: HTMLElement | null) => void;
  warm: (source: RowsSource) => void;
  /** Only the pop-up's code (a mark swept over in a chart: no request per mark; the rows load on the click). */
  warmCode: () => void;
  /** One transaction, in the row editor (a figure that is a single charge). */
  openTx: (row: DrawerRow) => void;
  warmTx: () => void;
  node: ReactNode;
} {
  const qc = useQueryClient();
  const [source, setSource] = useState<RowsSource | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [txRow, setTxRow] = useState<DrawerRow | null>(null);
  const trigger = useRef<HTMLElement | null>(null);

  const open = useCallback((s: RowsSource, el?: HTMLElement | null) => {
    trigger.current = el ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setSource(s);
    setIsOpen(true);
  }, []);
  const warm = useCallback(
    (s: RowsSource) => {
      void loadPopup();
      void qc.prefetchQuery(s.query);
    },
    [qc],
  );

  const warmCode = useCallback(() => void loadPopup(), []);
  const openTx = useCallback((row: DrawerRow) => setTxRow(row), []);
  const warmTx = useCallback(() => void loadSheet(), []);

  const node = (
    <>
      {source ? (
        <Suspense fallback={null}>
          <DetailsPopup source={source} open={isOpen} onOpenChange={setIsOpen} returnFocusTo={trigger.current} onSwap={setSource} />
        </Suspense>
      ) : null}
      {txRow ? (
        <Suspense fallback={null}>
          <TxSheet row={txRow} onClose={() => setTxRow(null)} />
        </Suspense>
      ) : null}
    </>
  );
  return { open, warm, warmCode, openTx, warmTx, node };
}
