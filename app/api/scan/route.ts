import { NextResponse } from "next/server";
import {
  aggregateCandles,
  countMissingCandles,
  getMarketTimeframe,
  isAlpacaStockSymbol,
  isMarketProduct,
  type Candle,
  type MarketTimeframeSeconds,
} from "../../lib/market-data";
import { fetchVestMarketCandles } from "../../lib/providers/vestmarkets";
import {
  fetchCoinbaseCandles,
  isCoinbaseProduct,
} from "../../lib/providers/coinbase";
import { fetchAlpacaStockCandles } from "../../lib/providers/alpaca-market-data";
import { buildPaperSignals } from "../../lib/paper-signals";
import {
  buildLocalAnalysis,
  combineTimeframes,
  summarizeTimeframe,
  type TimeframeLabel,
} from "../../lib/local-intelligence";

export const runtime = "nodejs";

type Direction = "LONG" | "SHORT";
type PriceZone = { low: number; high: number };
type ScanSetup = {
  direction: Direction;
  stage: string;
  explanation: string;
  liquidityLevel?: number;
  structureLevel?: number;
  sweepPrice?: number;
  sweepTime?: number;
  bosTime?: number | null;
  bosType?: "BOS" | "CHoCH" | null;
  fvgTime?: number | null;
  fvg?: PriceZone | null;
  entryZone?: PriceZone | null;
  stopLoss?: number | null;
  target1?: number | null;
  target2?: number | null;
  retestTime?: number | null;
  invalidation?: number;
  lastPrice?: number;
  latestEvent?: {
    type: "LIQUIDITY SWEEP" | "BOS" | "CHoCH" | "FVG FORMED" | "FVG RETEST" | "SETUP INVALIDATED";
    time: number;
    price: number;
  } | null;
};

function findPivots(c: Candle[], side: "high" | "low") {
  const result: number[] = [];
  const width = 2;

  for (let i = width; i < c.length - width; i++) {
    let valid = true;

    for (let j = 1; j <= width; j++) {
      if (side === "high") {
        if (c[i].high <= c[i-j].high || c[i].high <= c[i+j].high) valid = false;
      } else {
        if (c[i].low >= c[i-j].low || c[i].low >= c[i+j].low) valid = false;
      }
    }

    if (valid) result.push(i);
  }

  return result;
}

function getEntryPlan(
  direction: Direction,
  entryZone: PriceZone,
  sweepPrice: number
) {
  const entry = (entryZone.low + entryZone.high) / 2;
  const risk = direction === "LONG" ? entry - sweepPrice : sweepPrice - entry;

  if (!Number.isFinite(risk) || risk <= 0) return null;

  const target1 = direction === "LONG" ? entry + risk : entry - risk;
  const target2 = direction === "LONG" ? entry + 2 * risk : entry - 2 * risk;
  if (target1 <= 0 || target2 <= 0) return null;

  return {
    entryZone,
    stopLoss: sweepPrice,
    target1,
    target2,
  };
}

function getStructureTrend(
  c: Candle[],
  highs: number[],
  lows: number[],
  before: number
): "bullish" | "bearish" | "mixed" {
  const priorHighs = highs.filter((index) => index + 2 < before);
  const priorLows = lows.filter((index) => index + 2 < before);
  if (priorHighs.length < 2 || priorLows.length < 2) return "mixed";
  const [previousHigh, latestHigh] = priorHighs.slice(-2).map((index) => c[index].high);
  const [previousLow, latestLow] = priorLows.slice(-2).map((index) => c[index].low);
  if (latestHigh > previousHigh && latestLow > previousLow) return "bullish";
  if (latestHigh < previousHigh && latestLow < previousLow) return "bearish";
  return "mixed";
}

function analyzeDirection(
  c: Candle[],
  direction: Direction,
  highs: number[],
  lows: number[]
): ScanSetup {
  const start = Math.max(8, c.length - 55);
  let best: (ScanSetup & { sweepIndex: number }) | null = null;
  const bullish = direction === "LONG";

  for (let sweepIndex = start; sweepIndex < c.length; sweepIndex++) {
    const referencePivots = (bullish ? lows : highs)
      .filter(i => i + 2 < sweepIndex);

    const structurePivots = (bullish ? highs : lows)
      .filter(i => i + 2 < sweepIndex);

    if (!referencePivots.length || !structurePivots.length) continue;

    const referenceIndex = referencePivots[referencePivots.length - 1];
    const structureIndex = structurePivots[structurePivots.length - 1];

    const liquidityLevel = bullish
      ? c[referenceIndex].low
      : c[referenceIndex].high;

    const swept = bullish
      ? c[sweepIndex].low < liquidityLevel && c[sweepIndex].close > liquidityLevel
      : c[sweepIndex].high > liquidityLevel && c[sweepIndex].close < liquidityLevel;

    if (!swept) continue;

    const structureLevel = bullish
      ? c[structureIndex].high
      : c[structureIndex].low;
    const trendBeforeSweep = getStructureTrend(c, highs, lows, sweepIndex);

    let bosIndex = -1;

    for (let i = sweepIndex + 1; i < c.length; i++) {
      const broken = bullish
        ? c[i].close > structureLevel
        : c[i].close < structureLevel;

      if (broken) {
        bosIndex = i;
        break;
      }
    }

    let stage = "SWEEP DETECTED";
    let fvgIndex = -1;
    let zoneLow = 0;
    let zoneHigh = 0;
    let retestIndex = -1;

    if (bosIndex >= 0) {
      stage = "BOS CONFIRMED";

      for (let i = bosIndex + 1; i < c.length; i++) {
        if (i < 2) continue;

        const hasFvg = bullish
          ? c[i].low > c[i-2].high
          : c[i].high < c[i-2].low;

        if (hasFvg) {
          fvgIndex = i;
          zoneLow = bullish ? c[i-2].high : c[i].high;
          zoneHigh = bullish ? c[i].low : c[i-2].low;
          stage = "WAITING FOR RETEST";
          break;
        }
      }
    }

    if (fvgIndex >= 0) {
      for (let i = fvgIndex + 1; i < c.length; i++) {
        const overlaps = bullish
          ? c[i].low <= zoneHigh && c[i].high >= zoneLow
          : c[i].high >= zoneLow && c[i].low <= zoneHigh;

        const reaction = bullish
          ? c[i].close > c[i].open && c[i].close > (zoneLow + zoneHigh) / 2
          : c[i].close < c[i].open && c[i].close < (zoneLow + zoneHigh) / 2;

        if (overlaps && reaction) {
          retestIndex = i;
          stage = "ENTRY CANDIDATE";
          break;
        }
      }
    }

    const last = c[c.length - 1];
    const sweepPrice = bullish ? c[sweepIndex].low : c[sweepIndex].high;
    const entryPlan = fvgIndex >= 0
      ? getEntryPlan(direction, { low: zoneLow, high: zoneHigh }, sweepPrice)
      : null;
    const invalidationIndex = c.findIndex((candle, index) =>
      index > sweepIndex && (bullish
        ? candle.close < sweepPrice
        : candle.close > sweepPrice)
    );
    const invalidated = invalidationIndex >= 0;
    const retestIsFresh =
      retestIndex >= 0 && c.length - 1 - retestIndex <= 2;

    if (invalidated) {
      stage = "INVALIDATED";
    } else if (stage === "ENTRY CANDIDATE" && !entryPlan) {
      stage = "INVALID PLAN";
    } else if (retestIndex >= 0 && !retestIsFresh) {
      stage = "SETUP STALE";
    } else if (
      stage === "ENTRY CANDIDATE" &&
      entryPlan &&
      (bullish ? last.close >= entryPlan.target1 : last.close <= entryPlan.target1)
    ) {
      stage = "TARGET REACHED · REASSESS";
    }

    const showPlan =
      entryPlan !== null &&
      !["INVALIDATED", "SETUP STALE", "TARGET REACHED · REASSESS"].includes(stage);

    const events: NonNullable<ScanSetup["latestEvent"]>[] = [
      {
        type: "LIQUIDITY SWEEP",
        time: c[sweepIndex].time,
        price: liquidityLevel,
      },
    ];
    if (bosIndex >= 0) {
      events.push({
        type: trendBeforeSweep !== "mixed" &&
          trendBeforeSweep !== (bullish ? "bullish" : "bearish")
          ? "CHoCH"
          : "BOS",
        time: c[bosIndex].time,
        price: structureLevel,
      });
    }
    if (fvgIndex >= 0) {
      events.push({
        type: "FVG FORMED",
        time: c[fvgIndex].time,
        price: (zoneLow + zoneHigh) / 2,
      });
    }
    if (retestIndex >= 0) {
      events.push({
        type: "FVG RETEST",
        time: c[retestIndex].time,
        price: (zoneLow + zoneHigh) / 2,
      });
    }
    if (invalidated) {
      events.push({
        type: "SETUP INVALIDATED",
        time: c[invalidationIndex].time,
        price: sweepPrice,
      });
    }
    const relevantEvents = invalidated
      ? events.filter((event) => event.time <= c[invalidationIndex].time)
      : events;
    const latestEvent = relevantEvents.sort((left, right) => left.time - right.time).at(-1) ?? null;

    const candidate: ScanSetup = {
      direction,
      stage,
      liquidityLevel,
      structureLevel,
      sweepPrice,
      sweepTime: c[sweepIndex].time,
      bosTime: bosIndex >= 0 ? c[bosIndex].time : null,
      bosType: bosIndex >= 0 && trendBeforeSweep !== "mixed" &&
        trendBeforeSweep !== (bullish ? "bullish" : "bearish")
        ? "CHoCH"
        : bosIndex >= 0
        ? "BOS"
        : null,
      fvgTime: fvgIndex >= 0 ? c[fvgIndex].time : null,
      fvg: fvgIndex >= 0 ? { low: zoneLow, high: zoneHigh } : null,
      retestTime: retestIndex >= 0 ? c[retestIndex].time : null,
      entryZone: showPlan ? entryPlan.entryZone : null,
      stopLoss: showPlan ? entryPlan.stopLoss : null,
      target1: showPlan ? entryPlan.target1 : null,
      target2: showPlan ? entryPlan.target2 : null,
      invalidation: sweepPrice,
      lastPrice: last.close,
      latestEvent,
      explanation: stage === "ENTRY CANDIDATE"
        ? "Sweep, structure break, fair value gap and a recent retest were detected. This is a conditional candidate, not an order."
        : stage === "SETUP STALE"
        ? "The retest is more than two scanned candles old. Treat the setup as expired and wait for a new pattern."
        : stage === "INVALID PLAN"
        ? "The candidate does not produce a valid positive-risk plan from the detected FVG and sweep. No levels are shown."
        : stage === "TARGET REACHED · REASSESS"
        ? "Price has already reached the first 1R reference from the planned entry. Do not chase; reassess the market."
        : stage === "WAITING FOR RETEST"
        ? "Liquidity sweep, structure break and FVG detected. Waiting for a qualifying retest."
        : stage === "BOS CONFIRMED"
        ? "Liquidity sweep and structure break detected. Waiting for a fair value gap."
        : stage === "INVALIDATED"
        ? "Price crossed the sweep extreme. This setup is invalidated."
        : "Liquidity was swept and price closed back through the reference level. Waiting for structure confirmation."
    };

    if (!best || sweepIndex > Number(best.sweepIndex)) {
      best = { ...candidate, sweepIndex };
    }
  }

  if (best) {
    const { sweepIndex: _internal, ...publicResult } = best;
    return publicResult;
  }

  return {
    direction,
    stage: "WATCHING",
    explanation: "No qualifying liquidity sweep was detected in the scanned candles.",
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const provider = url.searchParams.get("provider") || "vest";
  const product = url.searchParams.get("product") ||
    (provider === "coinbase" ? "BTC-USD" : provider === "alpaca" ? "AAPL" : "BTC-PERP");
  const granularity = Number(url.searchParams.get("granularity") || 300);
  const timeframe = getMarketTimeframe(granularity);
  const supportedProduct = provider === "coinbase"
    ? isCoinbaseProduct(product)
    : provider === "alpaca"
      ? isAlpacaStockSymbol(product)
      : provider === "vest" && isMarketProduct(product);

  if (!supportedProduct || !timeframe) {
    return NextResponse.json(
      { error: "Unsupported market provider, product, or timeframe." },
      { status: 400 }
    );
  }

  try {
    async function fetchCandles(seconds: MarketTimeframeSeconds) {
      if (provider === "coinbase" && isCoinbaseProduct(product)) {
        return fetchCoinbaseCandles(product, seconds);
      }
      if (provider === "alpaca" && isAlpacaStockSymbol(product)) {
        return fetchAlpacaStockCandles(product, seconds);
      }
      if (provider === "vest" && isMarketProduct(product)) {
        return fetchVestMarketCandles(product, seconds);
      }
      throw new Error("Unsupported market provider or product.");
    }

    const requestedFrames: Array<{ label: TimeframeLabel; seconds: 60 | 300 | 900 | 3600 | 14400 | 86400 }> = [
      { label: "1m", seconds: 60 },
      { label: "5m", seconds: 300 },
      { label: "15m", seconds: 900 },
      { label: "1h", seconds: 3600 },
      { label: "4h", seconds: 14400 },
      { label: "1D", seconds: 86400 },
    ];
    const scans = await Promise.all(requestedFrames.map(async (frame) => {
      try {
        const providerCandles = await fetchCandles(frame.seconds);
        return {
          ...frame,
          candles: aggregateCandles(providerCandles, frame.seconds),
          error: undefined,
        };
      } catch (error) {
        return {
          ...frame,
          candles: [] as Candle[],
          error: error instanceof Error ? error.message : "Timeframe data unavailable.",
        };
      }
    }));
    const selectedCandles = timeframe.seconds === 1800 || timeframe.seconds === 21600 ||
        timeframe.seconds === 604800
      ? aggregateCandles(
          await fetchCandles(timeframe.seconds),
          timeframe.seconds
        )
      : scans.find((scan) => scan.seconds === timeframe.seconds)?.candles ?? [];
    const candles: Candle[] = selectedCandles;
    if (candles.length < 20) {
      return NextResponse.json({ error: "Not enough candle history to scan." }, { status: 502 });
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    const closedCandles = candles.filter(
      candle => candle.time + timeframe.seconds <= nowSeconds
    );
    const closedHighs = findPivots(closedCandles, "high");
    const closedLows = findPivots(closedCandles, "low");
    const setups = closedCandles.length >= 20
      ? [
          analyzeDirection(closedCandles, "LONG", closedHighs, closedLows),
          analyzeDirection(closedCandles, "SHORT", closedHighs, closedLows),
        ]
      : [];
    const timeframeSnapshots = scans.map((scan) =>
      summarizeTimeframe(
        scan.label,
        scan.candles,
        scan.seconds,
        nowSeconds,
        scan.error
      )
    );
    const multiTimeframe = combineTimeframes(timeframeSnapshots);
    const dailyCandles = scans.find((scan) => scan.seconds === 86400)?.candles ?? [];
    const currentDayCandles = scans.find((scan) => scan.seconds === 300)?.candles ?? [];
    const localAnalysis = buildLocalAnalysis({
      market: product,
      timeframe: timeframe.label,
      candles: closedCandles,
      dailyCandles,
      currentDayCandles,
      context: multiTimeframe,
      setups,
    });
    const primaryTimeframe = timeframeSnapshots.find((item) =>
      item.timeframe === timeframe.label
    );

    return NextResponse.json({
      product,
      granularity,
      source: provider === "coinbase"
        ? "Coinbase Exchange"
        : provider === "alpaca"
          ? "Alpaca IEX"
          : "Vest Markets",
      intelligenceMode: "LOCAL RULE-BASED",
      retrievedAt: new Date().toISOString(),
      stale:
        Math.floor(Date.now() / 1000) - candles[candles.length - 1].time >
        granularity * 2,
      missingCandleCount: countMissingCandles(candles, timeframe.seconds),
      candleCount: candles.length,
      lastCandleTime: candles[candles.length - 1].time,
      lastPrice: candles[candles.length - 1].close,
      setups: setups.length ? setups : [
        { direction: "LONG", stage: "WATCHING", explanation: "Not enough confirmed candle history to evaluate a setup." },
        { direction: "SHORT", stage: "WATCHING", explanation: "Not enough confirmed candle history to evaluate a setup." },
      ],
      analysis: localAnalysis,
      timeframeStatus: {
        selected: primaryTimeframe ?? null,
        multiTimeframe,
      },
      ...(provider === "vest" && {
        paperTrading: {
          timeframeSeconds: timeframe.seconds,
          latestClosedCandleTime: closedCandles.at(-1)?.time ?? null,
          strategySignals: buildPaperSignals(
            closedCandles,
            timeframe.seconds,
            setups,
            nowSeconds
          ),
        },
      }),
      note: "Rule-based educational analysis, not a validated trading system or trade instruction. Targets are illustrative 1R/2R references.",
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error
          ? error.message
          : "Unable to retrieve scanner candle data.",
      },
      { status: 502 }
    );
  }
}
