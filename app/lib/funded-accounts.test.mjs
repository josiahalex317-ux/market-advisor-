import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_FUNDED_ACCOUNT_PLAN,
  INSTANT_FUNDED_ACCOUNTS,
  getFundedAccountKey,
  getFundedAccountProgress,
  getMaxDrawdownAmount,
  isFundedAccountPlan,
} from "./funded-accounts.ts";

test("the default evaluation profile matches the confirmed 1k rules", () => {
  assert.equal(isFundedAccountPlan(DEFAULT_FUNDED_ACCOUNT_PLAN), true);
  assert.equal(getMaxDrawdownAmount(DEFAULT_FUNDED_ACCOUNT_PLAN), 60);
  assert.equal(DEFAULT_FUNDED_ACCOUNT_PLAN.riskPerTradePercent, 0.5);
  assert.equal(DEFAULT_FUNDED_ACCOUNT_PLAN.minimumRewardRisk, 3);
  assert.equal(DEFAULT_FUNDED_ACCOUNT_PLAN.startingBalance *
    DEFAULT_FUNDED_ACCOUNT_PLAN.profitTargetPercent / 100, 200);
});

test("instant-funded plans use Vest's listed fixed drawdown dollars", () => {
  assert.deepEqual(
    INSTANT_FUNDED_ACCOUNTS.map(({ startingBalance, maxDrawdown }) => [
      startingBalance,
      maxDrawdown,
    ]),
    [[500, 10], [5_000, 200], [10_000, 400], [25_000, 1_000], [50_000, 2_000]]
  );
});

test("evaluation progress reports goal, floor, remaining loss room, and breach", () => {
  const progress = getFundedAccountProgress(
    DEFAULT_FUNDED_ACCOUNT_PLAN,
    970,
    1_050
  );
  assert.equal(progress.profitRemaining, 230);
  assert.equal(progress.drawdownFloor, 940);
  assert.equal(progress.drawdownRemaining, 30);
  assert.equal(progress.drawdownBreached, false);

  const breached = getFundedAccountProgress(
    DEFAULT_FUNDED_ACCOUNT_PLAN,
    939,
    1_000
  );
  assert.equal(breached.drawdownBreached, true);
});

test("trailing drawdown follows the high-watermark while account keys preserve size histories", () => {
  const trailing = {
    ...DEFAULT_FUNDED_ACCOUNT_PLAN,
    drawdownMode: "trailing",
  };
  assert.equal(getFundedAccountProgress(trailing, 1_050, 1_100).drawdownFloor, 1_040);
  assert.equal(
    getFundedAccountKey(DEFAULT_FUNDED_ACCOUNT_PLAN),
    getFundedAccountKey(trailing)
  );
});

test("evaluation plan rejects unsupported size and rule values", () => {
  assert.equal(
    isFundedAccountPlan({ ...DEFAULT_FUNDED_ACCOUNT_PLAN, startingBalance: 999 }),
    false
  );
  assert.equal(
    isFundedAccountPlan({ ...DEFAULT_FUNDED_ACCOUNT_PLAN, maxDrawdownPercent: 9 }),
    false
  );
  assert.equal(
    isFundedAccountPlan({ ...DEFAULT_FUNDED_ACCOUNT_PLAN, minimumRewardRisk: 2 }),
    false
  );
});
