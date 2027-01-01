export type FlowSide = "buy" | "sell";

export type FlowEvent = {
  at: number;
  side: FlowSide;
  notional: number;
};

export type FlowSummary = {
  buyNotional: number;
  sellNotional: number;
  totalNotional: number;
  pressurePercent: number | null;
  tradeCount: number;
};

export function inferTickSide(
  previousPrice: number | null,
  currentPrice: number,
  previousSide: FlowSide | null
): FlowSide | null {
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return null;
  if (previousPrice === null || !Number.isFinite(previousPrice)) return null;
  if (currentPrice > previousPrice) return "buy";
  if (currentPrice < previousPrice) return "sell";
  return previousSide;
}

export function summarizeFlow(
  events: FlowEvent[],
  now = Date.now(),
  windowMs = 5 * 60 * 1000
): FlowSummary {
  const start = now - windowMs;
  let buyNotional = 0;
  let sellNotional = 0;
  let tradeCount = 0;

  for (const event of events) {
    if (
      !Number.isFinite(event.at) ||
      event.at < start ||
      event.at > now ||
      !Number.isFinite(event.notional) ||
      event.notional <= 0
    ) {
      continue;
    }

    if (event.side === "buy") buyNotional += event.notional;
    else sellNotional += event.notional;
    tradeCount += 1;
  }

  const totalNotional = buyNotional + sellNotional;
  return {
    buyNotional,
    sellNotional,
    totalNotional,
    pressurePercent: totalNotional > 0
      ? ((buyNotional - sellNotional) / totalNotional) * 100
      : null,
    tradeCount,
  };
}
