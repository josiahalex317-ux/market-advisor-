import {
  type AlpacaStockSymbol,
  type Candle,
  type MarketTimeframeSeconds,
} from "../market-data.ts";

const ALPACA_DATA_URL = "https://data.alpaca.markets";
const CANDLE_CACHE_TTL_MS = 10_000;
const candleCache = new Map<string, { expiresAt: number; candles: Candle[] }>();
const inFlightCandleRequests = new Map<string, Promise<Candle[]>>();

const ALPACA_TIMEFRAME_BY_SECONDS: Record<MarketTimeframeSeconds, string> = {
  60: "1Min",
  300: "5Min",
  900: "15Min",
  1800: "30Min",
  3600: "1Hour",
  14400: "1Hour",
  21600: "1Hour",
  86400: "1Day",
  604800: "1Day",
};

export class AlpacaMarketDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AlpacaMarketDataError";
  }
}

export function getAlpacaTimeframe(timeframeSeconds: MarketTimeframeSeconds) {
  return ALPACA_TIMEFRAME_BY_SECONDS[timeframeSeconds];
}

export function getAlpacaCredentials() {
  const keyId = process.env.APCA_API_KEY_ID?.trim();
  const secretKey = process.env.APCA_API_SECRET_KEY?.trim();
  if (!keyId || !secretKey) {
    throw new AlpacaMarketDataError(
      "Alpaca stock data credentials are not configured on the server."
    );
  }
  return { keyId, secretKey };
}

function parseAlpacaBar(value: unknown): Candle | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const bar = value as Record<string, unknown>;
  const time = typeof bar.t === "string"
    ? Math.floor(Date.parse(bar.t) / 1000)
    : NaN;
  const open = bar.o;
  const high = bar.h;
  const low = bar.l;
  const close = bar.c;
  const volume = bar.v;

  if (
    !Number.isSafeInteger(time) ||
    typeof open !== "number" ||
    typeof high !== "number" ||
    typeof low !== "number" ||
    typeof close !== "number" ||
    typeof volume !== "number" ||
    ![open, high, low, close, volume].every(Number.isFinite) ||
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

  return { time, open, high, low, close, volume };
}

export async function fetchAlpacaStockCandles(
  symbol: AlpacaStockSymbol,
  timeframeSeconds: MarketTimeframeSeconds
): Promise<Candle[]> {
  const timeframe = getAlpacaTimeframe(timeframeSeconds);
  const cacheKey = `${symbol}:${timeframe}`;
  const cached = candleCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.candles.map((candle) => ({ ...candle }));
  }
  const inFlight = inFlightCandleRequests.get(cacheKey);
  if (inFlight) return (await inFlight).map((candle) => ({ ...candle }));

  const request = fetchAlpacaPayload(symbol, timeframe);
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

async function fetchAlpacaPayload(
  symbol: AlpacaStockSymbol,
  timeframe: string
): Promise<Candle[]> {
  const { keyId, secretKey } = getAlpacaCredentials();
  const query = new URLSearchParams({
    timeframe,
    limit: "1000",
    feed: "iex",
    sort: "asc",
  });
  let response: Response;

  try {
    response = await fetch(
      `${ALPACA_DATA_URL}/v2/stocks/${encodeURIComponent(symbol)}/bars?${query}`,
      {
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "APCA-API-KEY-ID": keyId,
          "APCA-API-SECRET-KEY": secretKey,
        },
        signal: AbortSignal.timeout(12_000),
      }
    );
  } catch {
    throw new AlpacaMarketDataError("Unable to reach Alpaca stock data.");
  }

  if (!response.ok) {
    throw new AlpacaMarketDataError(
      `Alpaca stock data request failed with status ${response.status}.`
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AlpacaMarketDataError("Alpaca returned invalid stock candle data.");
  }

  if (!payload || typeof payload !== "object" || !("bars" in payload) ||
      !Array.isArray(payload.bars)) {
    throw new AlpacaMarketDataError("Alpaca returned an unexpected stock candle response.");
  }

  const candles = payload.bars
    .map(parseAlpacaBar)
    .filter((candle): candle is Candle => candle !== null)
    .sort((left, right) => left.time - right.time);
  if (!candles.length) {
    throw new AlpacaMarketDataError("Alpaca returned no valid stock candles.");
  }
  return candles;
}
