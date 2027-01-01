import {
  getVestMarketInterval,
  isMarketProduct,
  parseVestKline,
  type Candle,
  type MarketProduct,
  type MarketTimeframeSeconds,
} from "../market-data";

const VEST_MARKETS_API = "https://api-gateway.hz.vestmarkets.com";

export async function fetchVestMarketCandles(
  product: MarketProduct,
  timeframeSeconds: MarketTimeframeSeconds
): Promise<Candle[]> {
  if (!isMarketProduct(product)) {
    throw new Error("Unsupported Vest Markets perpetual.");
  }

  const query = new URLSearchParams({
    symbol: product,
    interval: getVestMarketInterval(timeframeSeconds),
  });
  let response: Response;

  try {
    response = await fetch(`${VEST_MARKETS_API}/v2/klines?${query}`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `Unable to reach Vest Markets candle data: ${error.message}`
        : "Unable to reach Vest Markets candle data."
    );
  }

  if (!response.ok) {
    throw new Error(
      `Vest Markets candle request failed with status ${response.status}.`
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Vest Markets returned invalid candle data.");
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    !("data" in payload) ||
    !Array.isArray(payload.data)
  ) {
    throw new Error("Vest Markets returned an unexpected candle response.");
  }

  const candles = payload.data
    .map(parseVestKline)
    .filter((candle): candle is Candle => candle !== null)
    .sort((left, right) => left.time - right.time);

  if (candles.length === 0) {
    throw new Error("Vest Markets returned no valid candles.");
  }

  return candles;
}
