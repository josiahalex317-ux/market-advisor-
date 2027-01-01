import { NextResponse } from "next/server";
import {
  aggregateCandles,
  countMissingCandles,
  getMarketTimeframe,
} from "../../../lib/market-data";
import {
  fetchCoinbaseCandles,
  isCoinbaseProduct,
} from "../../../lib/providers/coinbase";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const product = url.searchParams.get("product") || "BTC-USD";
  const granularity = Number(url.searchParams.get("granularity") || 300);
  const timeframe = getMarketTimeframe(granularity);

  if (
    !isCoinbaseProduct(product) ||
    !timeframe
  ) {
    return NextResponse.json(
      { error: "Unsupported Coinbase spot product or timeframe." },
      { status: 400 }
    );
  }

  try {
    const providerCandles = await fetchCoinbaseCandles(product, timeframe.seconds);
    const candles = aggregateCandles(providerCandles, timeframe.seconds);
    const retrievedAt = new Date().toISOString();
    const latestCandleTime = candles.at(-1)?.time ?? null;
    const ageSeconds = latestCandleTime === null
      ? null
      : Math.max(0, Math.floor(Date.now() / 1000) - latestCandleTime);

    return NextResponse.json({
      product,
      granularity,
      provider: "Coinbase Exchange",
      retrievedAt,
      dataQuality: {
        stale: ageSeconds !== null && ageSeconds > granularity * 2,
        ageSeconds,
        candleCount: candles.length,
        missingCandleCount: countMissingCandles(candles, timeframe.seconds),
      },
      candles,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error
          ? error.message
          : "Unable to retrieve Coinbase candle data.",
      },
      { status: 502 }
    );
  }
}
