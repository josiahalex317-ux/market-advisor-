import { NextResponse } from "next/server";
import {
  aggregateCandles,
  countMissingCandles,
  getMarketTimeframe,
  isAlpacaStockSymbol,
} from "../../../lib/market-data";
import { fetchAlpacaStockCandles } from "../../../lib/providers/alpaca-market-data";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const symbol = url.searchParams.get("symbol") || "AAPL";
  const granularity = Number(url.searchParams.get("granularity") || 300);
  const timeframe = getMarketTimeframe(granularity);

  if (!isAlpacaStockSymbol(symbol) || !timeframe) {
    return NextResponse.json(
      { error: "Unsupported Alpaca stock symbol or timeframe." },
      { status: 400 }
    );
  }

  try {
    const providerCandles = await fetchAlpacaStockCandles(symbol, timeframe.seconds);
    const candles = aggregateCandles(providerCandles, timeframe.seconds);
    const latestCandleTime = candles.at(-1)?.time ?? null;
    const ageSeconds = latestCandleTime === null
      ? null
      : Math.max(0, Math.floor(Date.now() / 1000) - latestCandleTime);

    return NextResponse.json({
      symbol,
      granularity,
      provider: "Alpaca IEX",
      retrievedAt: new Date().toISOString(),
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
          : "Unable to retrieve Alpaca stock data.",
      },
      { status: 502 }
    );
  }
}
