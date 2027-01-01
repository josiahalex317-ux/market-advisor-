import type { Candle } from "./market-data";

export type PaperSignalStrategy =
  | "liquidity-retest"
  | "ema-pullback"
  | "rsi-reversal";

export const PAPER_SIGNAL_REWARD_RISK = 3;

export const PAPER_STRATEGIES: Array<{
  id: PaperSignalStrategy;
  label: string;
  setup: string;
  entryRule: string;
  exitRule: string;
}> = [
  {
    id: "liquidity-retest",
    label: "Liquidity sweep & retest",
    setup: "A sweep reclaims a marked swing level, then retests the reclaim.",
    entryRule: "Wait for the scanner's retest candidate and a candle close in its entry zone.",
    exitRule: "Use the displayed invalidation as the stop and target at least 3R.",
  },
  {
    id: "ema-pullback",
    label: "EMA trend pullback",
    setup: "The 20 EMA is aligned with the 50 EMA and price pulls back through the trend.",
    entryRule: "Enter only after a completed candle closes back across the 20 EMA.",
    exitRule: "Place the stop beyond the signal candle and target at least 3R.",
  },
  {
    id: "rsi-reversal",
    label: "RSI 30/70 reversal",
    setup: "RSI exits an extreme and price confirms with a close in the reversal direction.",
    entryRule: "Wait for RSI to reclaim 30 or fall back below 70 on a completed candle.",
    exitRule: "Use the signal candle extreme for invalidation and target at least 3R.",
  },
];

export type PaperSignal = {
  strategy: PaperSignalStrategy;
  direction: "LONG" | "SHORT";
  signalCandleTime: number;
  referencePrice: number;
  stopLoss: number;
  targetPrice: number;
};

type LiquiditySetup = {
  direction: "LONG" | "SHORT";
  stage: string;
  retestTime?: number | null;
  entryZone?: { low: number; high: number } | null;
  stopLoss?: number | null;
  target1?: number | null;
};

function calculateEma(values: number[], period: number) {
  const result: Array<number | null> = Array(values.length).fill(null);
  if (values.length < period) return result;

  const multiplier = 2 / (period + 1);
  let previous =
    values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  result[period - 1] = previous;

  for (let index = period; index < values.length; index++) {
    previous = values[index] * multiplier + previous * (1 - multiplier);
    result[index] = previous;
  }

  return result;
}

function calculateRsi(values: number[], period = 14) {
  if (values.length <= period) return null;

  let gains = 0;
  let losses = 0;
  for (let index = values.length - period; index < values.length; index++) {
    const difference = values[index] - values[index - 1];
    if (difference > 0) gains += difference;
    else losses -= difference;
  }

  if (losses === 0) return 100;
  const relativeStrength = gains / losses;
  return 100 - 100 / (1 + relativeStrength);
}

function createSignal(
  strategy: PaperSignalStrategy,
  direction: "LONG" | "SHORT",
  candle: Candle,
  stopLoss: number,
  targetPrice: number
): PaperSignal | null {
  const risk = direction === "LONG"
    ? candle.close - stopLoss
    : stopLoss - candle.close;
  const reward = direction === "LONG"
    ? targetPrice - candle.close
    : candle.close - targetPrice;

  if (
    !Number.isFinite(risk) ||
    risk <= 0 ||
    !Number.isFinite(reward) ||
    reward <= 0 ||
    !Number.isFinite(targetPrice) ||
    targetPrice <= 0
  ) {
    return null;
  }

  return {
    strategy,
    direction,
    signalCandleTime: candle.time,
    referencePrice: candle.close,
    stopLoss,
    targetPrice,
  };
}

export function buildPaperSignals(
  candles: Candle[],
  timeframeSeconds: number,
  liquiditySetups: LiquiditySetup[],
  nowSeconds = Math.floor(Date.now() / 1000)
): PaperSignal[] {
  const completeCandles = candles.filter(
    (candle) => candle.time + timeframeSeconds <= nowSeconds
  );
  if (completeCandles.length < 52) return [];

  const recentCandles = completeCandles.slice(-52);
  if (
    recentCandles.some(
      (candle, index) =>
        index > 0 &&
        candle.time - recentCandles[index - 1].time !== timeframeSeconds
    )
  ) {
    return [];
  }

  const current = completeCandles.at(-1)!;
  const previous = completeCandles.at(-2)!;
  if (current.time - previous.time !== timeframeSeconds) return [];

  const closes = completeCandles.map((candle) => candle.close);
  const currentEma20 = calculateEma(closes, 20).at(-1);
  const previousEma20 = calculateEma(closes.slice(0, -1), 20).at(-1);
  const currentEma50 = calculateEma(closes, 50).at(-1);
  const previousRsi = calculateRsi(closes.slice(0, -1));
  const currentRsi = calculateRsi(closes);
  const signals: PaperSignal[] = [];

  if (
    currentEma20 != null &&
    previousEma20 != null &&
    currentEma50 != null
  ) {
    if (
      currentEma20 > currentEma50 &&
      previous.close <= previousEma20 &&
      current.close > currentEma20
    ) {
      const risk = current.close - current.low;
      const signal = createSignal(
        "ema-pullback",
        "LONG",
        current,
        current.low,
        current.close + risk * PAPER_SIGNAL_REWARD_RISK
      );
      if (signal) signals.push(signal);
    } else if (
      currentEma20 < currentEma50 &&
      previous.close >= previousEma20 &&
      current.close < currentEma20
    ) {
      const risk = current.high - current.close;
      const signal = createSignal(
        "ema-pullback",
        "SHORT",
        current,
        current.high,
        current.close - risk * PAPER_SIGNAL_REWARD_RISK
      );
      if (signal) signals.push(signal);
    }
  }

  if (previousRsi !== null && currentRsi !== null) {
    if (
      previousRsi <= 30 &&
      currentRsi > 30 &&
      current.close > previous.close
    ) {
      const signal = createSignal(
        "rsi-reversal",
        "LONG",
        current,
        current.low,
        current.close +
          (current.close - current.low) * PAPER_SIGNAL_REWARD_RISK
      );
      if (signal) signals.push(signal);
    } else if (
      previousRsi >= 70 &&
      currentRsi < 70 &&
      current.close < previous.close
    ) {
      const signal = createSignal(
        "rsi-reversal",
        "SHORT",
        current,
        current.high,
        current.close -
          (current.high - current.close) * PAPER_SIGNAL_REWARD_RISK
      );
      if (signal) signals.push(signal);
    }
  }

  for (const setup of liquiditySetups) {
    if (
      setup.stage !== "ENTRY CANDIDATE" ||
      setup.retestTime == null ||
      setup.retestTime > current.time ||
      !setup.entryZone ||
      setup.stopLoss == null ||
      setup.target1 == null ||
      current.close < setup.entryZone.low ||
      current.close > setup.entryZone.high
    ) {
      continue;
    }

    const risk = setup.direction === "LONG"
      ? current.close - setup.stopLoss
      : setup.stopLoss - current.close;
    if (!Number.isFinite(risk) || risk <= 0) continue;

    const signal = createSignal(
      "liquidity-retest",
      setup.direction,
      current,
      setup.stopLoss,
      current.close +
        (setup.direction === "LONG" ? 1 : -1) *
          risk *
          PAPER_SIGNAL_REWARD_RISK
    );
    if (signal) signals.push(signal);
  }

  return signals;
}

export function enforceMinimumRewardRisk(
  signals: PaperSignal[],
  minimumRewardRisk: number
): PaperSignal[] {
  const requiredRewardRisk = Number.isFinite(minimumRewardRisk)
    ? Math.max(PAPER_SIGNAL_REWARD_RISK, minimumRewardRisk)
    : PAPER_SIGNAL_REWARD_RISK;

  return signals.map((signal) => {
    const risk = Math.abs(signal.referencePrice - signal.stopLoss);
    if (!Number.isFinite(risk) || risk <= 0) return signal;

    const existingReward = signal.direction === "LONG"
      ? signal.targetPrice - signal.referencePrice
      : signal.referencePrice - signal.targetPrice;
    const rewardRisk = existingReward > 0 ? existingReward / risk : 0;
    const selectedRewardRisk = Math.max(requiredRewardRisk, rewardRisk);
    return {
      ...signal,
      targetPrice: signal.referencePrice +
        (signal.direction === "LONG" ? 1 : -1) * risk * selectedRewardRisk,
    };
  });
}
