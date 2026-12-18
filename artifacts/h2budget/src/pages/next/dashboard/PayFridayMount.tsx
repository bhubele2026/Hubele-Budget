// ⭐ STAGE 2: the Debt page's "Pay this Friday" row, mounted for the Overview (lazy chunk: it reads the `features`
// module). It draws what `PayThisFridayRow` draws (nothing for a monthly household) and leaves the Home perf mark the
// idle warm-up waits for once the weekly plan is in (a monthly household never leaves it: the warm-up gives up on a
// mark that does not come, as it does for a failed read).
import { useReadyMark } from "@/lib/perfMarks";
import { PayThisFridayRow, usePayThisFriday } from "@/pages/debt/PayThisFriday";

export default function PayFridayMount() {
  const s = usePayThisFriday();
  useReadyMark("h2:weekly-pay-ready", s.plan !== undefined);
  return <PayThisFridayRow />;
}
