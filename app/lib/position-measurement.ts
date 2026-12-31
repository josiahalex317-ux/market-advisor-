export type PositionDirection = "LONG" | "SHORT";
export type PositionValues = {
  entry: string;
  stopLoss: string;
  target1: string;
  target2: string;
  target3: string;
  accountSize: string;
  riskPercent: string;
};

export function parsePositiveNumber(value: string): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function calculatePositionMetrics(
  direction: PositionDirection,
  plan: PositionValues
) {
  const entry = parsePositiveNumber(plan.entry);
  const stop = parsePositiveNumber(plan.stopLoss);
  const accountSize = parsePositiveNumber(plan.accountSize);
  const riskPercent = parsePositiveNumber(plan.riskPercent);
  if (
    entry === null ||
    stop === null ||
    accountSize === null ||
    riskPercent === null ||
    riskPercent > 100
  ) return null;

  const riskPerUnit = Math.abs(entry - stop);
  if (
    riskPerUnit <= 0 ||
    (direction === "LONG" ? stop >= entry : stop <= entry)
  ) return null;

  const riskDollars = accountSize * riskPercent / 100;
  const quantity = riskDollars / riskPerUnit;
  const notional = quantity * entry;
  const targetResults = [plan.target1, plan.target2, plan.target3].map((value) => {
    const targetPrice = parsePositiveNumber(value);
    if (targetPrice === null) return null;
    const rewardPerUnit = direction === "LONG" ? targetPrice - entry : entry - targetPrice;
    if (rewardPerUnit <= 0) return null;
    return {
      price: targetPrice,
      dollars: quantity * rewardPerUnit,
      ratio: rewardPerUnit / riskPerUnit,
    };
  });
  return {
    riskDollars,
    quantity,
    notional,
    leverage: notional / accountSize,
    accountRiskPercent: riskDollars / accountSize * 100,
    targetResults,
  };
}
