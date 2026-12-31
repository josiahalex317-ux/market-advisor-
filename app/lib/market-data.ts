export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export const MARKET_PRODUCTS = [
  "BTC-USD",
  "ETH-USD",
  "SOL-USD",
  "XRP-USD",
  "LTC-USD",
  "DOGE-USD",
  "ADA-USD",
  "AVAX-USD",
  "LINK-USD",
] as const;

export type MarketProduct = (typeof MARKET_PRODUCTS)[number];

export const MARKET_TIMEFRAMES = [
  { label: "1m", seconds: 60 },
  { label: "5m", seconds: 300 },
  { label: "15m", seconds: 900 },
  { label: "30m", seconds: 1800 },
  { label: "1h", seconds: 3600 },
  { label: "4h", seconds: 14400 },
  { label: "6h", seconds: 21600 },
  { label: "1D", seconds: 86400 },
  { label: "1W", seconds: 604800 },
] as const;

export type MarketTimeframeSeconds =
  (typeof MARKET_TIMEFRAMES)[number]["seconds"];

export function isMarketProduct(value: string): value is MarketProduct {
  return MARKET_PRODUCTS.some((product) => product === value);
}

export function getMarketTimeframe(value: number) {
  return MARKET_TIMEFRAMES.find((timeframe) => timeframe.seconds === value);
}

export function getCandleBucketStart(
  time: number,
  timeframeSeconds: MarketTimeframeSeconds
) {
  if (timeframeSeconds !== 604800) {
    return Math.floor(time / timeframeSeconds) * timeframeSeconds;
  }

  const date = new Date(time * 1000);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return Math.floor(date.getTime() / 1000);
}

export function aggregateCandles(
  candles: Candle[],
  timeframeSeconds: MarketTimeframeSeconds
): Candle[] {
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const aggregated = new Map<number, Candle>();

  for (const candle of sorted) {
    const time = getCandleBucketStart(candle.time, timeframeSeconds);
    const existing = aggregated.get(time);

    if (!existing) {
      aggregated.set(time, { ...candle, time });
      continue;
    }

    existing.high = Math.max(existing.high, candle.high);
    existing.low = Math.min(existing.low, candle.low);
    existing.close = candle.close;
    existing.volume += candle.volume;
  }

  return [...aggregated.values()];
}

export function countMissingCandles(
  candles: Candle[],
  timeframeSeconds: MarketTimeframeSeconds
) {
  let missing = 0;

  for (let i = 1; i < candles.length; i++) {
    const elapsed = candles[i].time - candles[i - 1].time;
    if (elapsed > timeframeSeconds) {
      missing += Math.floor(elapsed / timeframeSeconds) - 1;
    }
  }

  return missing;
}
