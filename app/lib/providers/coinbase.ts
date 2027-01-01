import {
  COINBASE_PRODUCTS,
  isCoinbaseProduct,
  type Candle,
  type CoinbaseProduct,
  type MarketTimeframeSeconds,
} from "../market-data.ts";

export { COINBASE_PRODUCTS, isCoinbaseProduct };
export type { CoinbaseProduct };

const COINBASE_GRANULARITY_BY_TIMEFRAME: Record<MarketTimeframeSeconds, number> = {
  60: 60,
  300: 300,
  900: 900,
  1800: 300,
  3600: 3600,
  14400: 3600,
  21600: 21600,
  86400: 86400,
  604800: 86400,
};

const CANDLE_CACHE_TTL_MS = 30_000;
const candleCache = new Map<string, { expiresAt: number; candles: Candle[] }>();
const inFlightCandleRequests = new Map<string, Promise<Candle[]>>();

export function getCoinbaseGranularity(
  timeframeSeconds: MarketTimeframeSeconds
) {
  return COINBASE_GRANULARITY_BY_TIMEFRAME[timeframeSeconds];
}

export class MarketDataProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarketDataProviderError";
  }
}

function parseCoinbaseRow(row: unknown): Candle | null {
  if (!Array.isArray(row) || row.length < 6) return null;

  const [time, low, high, open, close, volume] = row;
  const values = [time, low, high, open, close, volume];

  if (!values.every((value) => typeof value === "number" && Number.isFinite(value))) {
    return null;
  }

  if (
    !Number.isInteger(time) ||
    time < 0 ||
    low <= 0 ||
    high < low ||
    open < low ||
    open > high ||
    close < low ||
    close > high ||
    volume < 0
  ) {
    return null;
  }

  return { time, low, high, open, close, volume };
}

export async function fetchCoinbaseCandles(
  product: CoinbaseProduct,
  timeframeSeconds: MarketTimeframeSeconds
): Promise<Candle[]> {
  const granularity = getCoinbaseGranularity(timeframeSeconds);
  const cacheKey = `${product}:${granularity}`;
  const cached = candleCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.candles.map((candle) => ({ ...candle }));
  }
  const inFlight = inFlightCandleRequests.get(cacheKey);
  if (inFlight) return (await inFlight).map((candle) => ({ ...candle }));

  const request = fetchCoinbasePayload(product, granularity);
  inFlightCandleRequests.set(cacheKey, request);
  try {
    const candles = await request;
    candleCache.set(cacheKey, {
      expiresAt: Date.now() + CANDLE_CACHE_TTL_MS,
      candles,
    });
    return candles.map((candle) => ({ ...candle }));
  } finally {
    inFlightCandleRequests.delete(cacheKey);
  }
}

async function fetchCoinbasePayload(
  product: CoinbaseProduct,
  granularity: number
): Promise<Candle[]> {
  const query = new URLSearchParams({ granularity: String(granularity) });
  let response: Response;

  try {
    response = await fetch(
      `https://api.exchange.coinbase.com/products/${product}/candles?${query}`,
      {
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(12000),
      }
    );
  } catch {
    throw new MarketDataProviderError("Unable to reach Coinbase candle data.");
  }

  if (!response.ok) {
    throw new MarketDataProviderError(
      `Coinbase candle request failed with status ${response.status}.`
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new MarketDataProviderError("Coinbase returned invalid candle data.");
  }

  if (!Array.isArray(payload)) {
    throw new MarketDataProviderError("Coinbase returned an unexpected candle response.");
  }

  const candles = payload
    .map(parseCoinbaseRow)
    .filter((candle): candle is Candle => candle !== null)
    .sort((a, b) => a.time - b.time);

  if (candles.length === 0) {
    throw new MarketDataProviderError("Coinbase returned no valid candles.");
  }

  return candles;
}
