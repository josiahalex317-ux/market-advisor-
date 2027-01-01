export type FundedProgram = "evaluation" | "instant";
export type DrawdownMode = "static" | "trailing";
export const PAPER_REWARD_RISK_OPTIONS = [3, 4, 5] as const;

export type FundedAccountPlan = {
  program: FundedProgram;
  startingBalance: number;
  profitTargetPercent: number;
  maxDrawdownPercent: number;
  profitSplitPercent: number;
  drawdownMode: DrawdownMode;
  riskPerTradePercent: number;
  minimumRewardRisk: number;
  planningHorizonDays: number;
};

export const INSTANT_FUNDED_ACCOUNTS = [
  { startingBalance: 500, maxDrawdown: 10, profitSplitPercent: 95 },
  { startingBalance: 5_000, maxDrawdown: 200, profitSplitPercent: 95 },
  { startingBalance: 10_000, maxDrawdown: 400, profitSplitPercent: 95 },
  { startingBalance: 25_000, maxDrawdown: 1_000, profitSplitPercent: 95 },
  { startingBalance: 50_000, maxDrawdown: 2_000, profitSplitPercent: 95 },
] as const;

export const DEFAULT_FUNDED_ACCOUNT_PLAN: FundedAccountPlan = {
  program: "evaluation",
  startingBalance: 1_000,
  profitTargetPercent: 20,
  maxDrawdownPercent: 6,
  profitSplitPercent: 70,
  drawdownMode: "static",
  riskPerTradePercent: 0.5,
  minimumRewardRisk: 3,
  planningHorizonDays: 20,
};

export function isFundedAccountPlan(value: unknown): value is FundedAccountPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const plan = value as Record<string, unknown>;
  const riskPerTradePercent = plan.riskPerTradePercent;
  const minimumRewardRisk = plan.minimumRewardRisk;
  const planningHorizonDays = plan.planningHorizonDays;

  if (
    (plan.program !== "evaluation" && plan.program !== "instant") ||
    typeof plan.startingBalance !== "number" ||
    !Number.isFinite(plan.startingBalance) ||
    typeof plan.profitTargetPercent !== "number" ||
    !Number.isFinite(plan.profitTargetPercent) ||
    typeof plan.maxDrawdownPercent !== "number" ||
    !Number.isFinite(plan.maxDrawdownPercent) ||
    typeof plan.profitSplitPercent !== "number" ||
    !Number.isFinite(plan.profitSplitPercent) ||
    typeof plan.riskPerTradePercent !== "number" ||
    !Number.isFinite(plan.riskPerTradePercent) ||
    typeof plan.minimumRewardRisk !== "number" ||
    !Number.isFinite(plan.minimumRewardRisk) ||
    typeof plan.planningHorizonDays !== "number" ||
    !Number.isFinite(plan.planningHorizonDays) ||
    (plan.drawdownMode !== "static" && plan.drawdownMode !== "trailing")
  ) {
    return false;
  }

  if (
    typeof riskPerTradePercent !== "number" ||
    !Number.isFinite(riskPerTradePercent) ||
    typeof minimumRewardRisk !== "number" ||
    !Number.isFinite(minimumRewardRisk) ||
    typeof planningHorizonDays !== "number" ||
    !Number.isFinite(planningHorizonDays)
  ) {
    return false;
  }

  if (plan.program === "evaluation") {
    return (
      plan.startingBalance >= 1_000 &&
      plan.startingBalance <= 100_000 &&
      plan.startingBalance % 1_000 === 0 &&
      plan.profitTargetPercent >= 5 &&
      plan.profitTargetPercent <= 20 &&
      plan.maxDrawdownPercent >= 6 &&
      plan.maxDrawdownPercent <= 8 &&
      plan.profitSplitPercent >= 70 &&
      plan.profitSplitPercent <= 95 &&
      riskPerTradePercent >= 0.1 &&
      riskPerTradePercent <= 1 &&
      PAPER_REWARD_RISK_OPTIONS.some((value) => value === minimumRewardRisk) &&
      [10, 20, 30].includes(planningHorizonDays)
    );
  }

  return INSTANT_FUNDED_ACCOUNTS.some(
    (account) =>
      account.startingBalance === plan.startingBalance &&
      account.profitSplitPercent === plan.profitSplitPercent &&
      riskPerTradePercent >= 0.1 &&
      riskPerTradePercent <= 1 &&
      PAPER_REWARD_RISK_OPTIONS.some((value) => value === minimumRewardRisk) &&
      [10, 20, 30].includes(planningHorizonDays)
  );
}

export function getFundedAccountKey(plan: FundedAccountPlan) {
  return `${plan.program}:${plan.startingBalance}`;
}

export function getMaxDrawdownAmount(plan: FundedAccountPlan) {
  if (plan.program === "instant") {
    const account = INSTANT_FUNDED_ACCOUNTS.find(
      (item) => item.startingBalance === plan.startingBalance
    );
    if (!account) throw new Error("Unsupported instant-funded account size.");
    return account.maxDrawdown;
  }
  return plan.startingBalance * (plan.maxDrawdownPercent / 100);
}

export function getFundedAccountProgress(
  plan: FundedAccountPlan,
  equity: number,
  highWatermark: number
) {
  const maxDrawdown = getMaxDrawdownAmount(plan);
  const peak = Math.max(plan.startingBalance, highWatermark);
  const drawdownFloor = plan.drawdownMode === "trailing"
    ? peak - maxDrawdown
    : plan.startingBalance - maxDrawdown;
  const profitTarget = plan.program === "evaluation"
    ? plan.startingBalance * (plan.profitTargetPercent / 100)
    : null;

  return {
    equity,
    profitTarget,
    profitProgress: equity - plan.startingBalance,
    profitRemaining: profitTarget === null
      ? null
      : Math.max(0, plan.startingBalance + profitTarget - equity),
    drawdownFloor,
    drawdownRemaining: Math.max(0, equity - drawdownFloor),
    drawdownUsed: Math.max(
      0,
      (plan.drawdownMode === "trailing" ? peak : plan.startingBalance) - equity
    ),
    drawdownBreached: equity <= drawdownFloor,
  };
}
