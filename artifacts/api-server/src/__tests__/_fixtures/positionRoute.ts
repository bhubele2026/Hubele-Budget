// Test-only: serves the money position at /money/position so the suites that use it as a read oracle
// (the cash-until-payday and spent-this-week figures behind the monitor's shortfall check) keep reading it.
// The app itself has no such route since Stage 12.
import { Router } from "express";
import { buildMoneyPosition } from "../../lib/moneyPosition";

const router = Router();
router.get("/money/position", async (req, res) => {
  res.json(await buildMoneyPosition(req.householdId!, req.householdOwnerId!));
});
export default router;
