export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export const MARKET_PRODUCTS = [
  "BTC-PERP",
  "ETH-PERP",
  "SOL-PERP",
  "HYPE-PERP",
  "ZEC-PERP",
] as const;

export type MarketProduct = (typeof MARKET_PRODUCTS)[number];

export const COINBASE_PRODUCTS = [
  "BTC-USD",
  "ETH-USD",
  "SOL-USD",
  "XRP-USD",
  "DOGE-USD",
  "ADA-USD",
  "LINK-USD",
  "AVAX-USD",
  "LTC-USD",
  "BCH-USD",
  "DOT-USD",
] as const;

export type CoinbaseProduct = (typeof COINBASE_PRODUCTS)[number];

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

export function isCoinbaseProduct(value: string): value is CoinbaseProduct {
  return COINBASE_PRODUCTS.some((product) => product === value);
}

export const ALPACA_STOCK_SYMBOLS = ["AAPL", "MSFT", "NVDA", "TSLA"] as const;
export type AlpacaStockSymbol = (typeof ALPACA_STOCK_SYMBOLS)[number];

export function isAlpacaStockSymbol(value: string): value is AlpacaStockSymbol {
  return ALPACA_STOCK_SYMBOLS.some((symbol) => symbol === value);
}

export function getMarketTimeframe(value: number) {
  return MARKET_TIMEFRAMES.find((timeframe) => timeframe.seconds === value);
}

export function getVestMarketInterval(
  timeframeSeconds: MarketTimeframeSeconds
) {
  const intervals: Record<MarketTimeframeSeconds, string> = {
    60: "1m",
    300: "5m",
    900: "15m",
    1800: "30m",
    3600: "1h",
    14400: "4h",
    21600: "6h",
    86400: "1d",
    604800: "1w",
  };

  return intervals[timeframeSeconds];
}

export function parseVestKline(row: unknown): Candle | null {
  if (!Array.isArray(row) || row.length < 6) return null;

  const [timeMs, rawOpen, rawHigh, rawLow, rawClose, rawVolume] = row;
  const values = [timeMs, rawOpen, rawHigh, rawLow, rawClose, rawVolume].map(Number);
  const [timestamp, open, high, low, close, volume] = values;

  if (
    !values.every(Number.isFinite) ||
    !Number.isSafeInteger(timestamp) ||
    timestamp < 1_000_000_000_000 ||
    open <= 0 ||
    high < low ||
    open < low ||
    open > high ||
    close < low ||
    close > high ||
    volume < 0
  ) {
    return null;
  }

  return {
    time: Math.floor(timestamp / 1000),
    open,
    high,
    low,
    close,
    volume,
  };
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
