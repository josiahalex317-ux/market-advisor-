import { NextResponse } from "next/server";
import {
  aggregateCandles,
  countMissingCandles,
  getMarketTimeframe,
  isMarketProduct,
} from "../../../lib/market-data";
import { fetchCoinbaseCandles } from "../../../lib/providers/coinbase";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const product = url.searchParams.get("product") || "BTC-USD";
  const granularity = Number(url.searchParams.get("granularity") || 300);
  const timeframe = getMarketTimeframe(granularity);

  if (!isMarketProduct(product) || !timeframe) {
    return NextResponse.json(
      { error: "Unsupported Coinbase market or timeframe." },
      { status: 400 }
    );
  }

  try {
    const providerCandles = await fetchCoinbaseCandles(product, timeframe.seconds);
    const candles = aggregateCandles(providerCandles, timeframe.seconds);
    const retrievedAt = new Date().toISOString();
    const latestCandleTime = candles[candles.length - 1]?.time ?? null;
    const ageSeconds = latestCandleTime === null
      ? null
      : Math.max(0, Math.floor(Date.now() / 1000) - latestCandleTime);
    const missingCandleCount = countMissingCandles(candles, timeframe.seconds);

    if (candles.length === 0 || latestCandleTime === null) {
      return NextResponse.json(
        { error: "Coinbase returned no candles for the selected timeframe." },
        { status: 502 }
      );
    }

    return NextResponse.json({
      product,
      granularity,
      provider: "Coinbase Exchange",
      retrievedAt,
      dataQuality: {
        stale: ageSeconds !== null && ageSeconds > granularity * 2,
        ageSeconds,
        missingCandleCount,
        candleCount: candles.length,
      },
      candles,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error
          ? error.message
          : "Unable to retrieve candle data.",
      },
      { status: 502 }
    );
  }
}
