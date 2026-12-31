import type { Candle } from "./market-data";

export type MarketDirection = "bullish" | "bearish" | "consolidating" | "unavailable";
export type TimeframeLabel = "1m" | "5m" | "15m" | "1h" | "4h" | "1D";

export type IndicatorSnapshot = {
  direction: MarketDirection;
  close: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  atr14: number | null;
  volumeRatio20: number | null;
  candleCount: number;
};

export type TimeframeSnapshot = IndicatorSnapshot & {
  timeframe: TimeframeLabel;
  available: boolean;
  lastClosedTime: number | null;
  stale: boolean;
  error?: string;
};

export type MultiTimeframeContext = {
  timeframes: TimeframeSnapshot[];
  higherTimeframeDirection: MarketDirection;
  lowerTimeframeDirection: MarketDirection;
  conflicting: boolean;
};

export type CoachSetup = {
  direction: "LONG" | "SHORT";
  stage: string;
  explanation: string;
  liquidityLevel?: number;
  structureLevel?: number;
  sweepPrice?: number;
  sweepTime?: number;
  bosTime?: number | null;
  bosType?: "BOS" | "CHoCH" | null;
  fvgTime?: number | null;
  fvg?: { low: number; high: number } | null;
  entryZone?: { low: number; high: number } | null;
  stopLoss?: number | null;
  target1?: number | null;
  target2?: number | null;
  retestTime?: number | null;
  invalidation?: number;
  lastPrice?: number;
  latestEvent?: {
    type: "LIQUIDITY SWEEP" | "BOS" | "CHoCH" | "FVG FORMED" | "FVG RETEST" | "SETUP INVALIDATED" | "LEVEL APPROACH";
    time: number;
    price: number;
    detail?: string;
  } | null;
};

export type LocalAnalysis = {
  mode: "LOCAL RULE-BASED";
  direction: MarketDirection;
  indicators: IndicatorSnapshot;
  multiTimeframe: MultiTimeframeContext;
  latestClosedTime: number | null;
  currentDayHigh: number | null;
  currentDayLow: number | null;
  previousDayHigh: number | null;
  previousDayLow: number | null;
  support: number | null;
  resistance: number | null;
  whatHappened: string;
  whyItMatters: string;
  whatToWaitFor: string;
  nextKeyLevel: number | null;
  longScenario: string;
  shortScenario: string;
  invalidation: string;
  readiness: string;
  events: Array<{
    id: string;
    market: string;
    timeframe: string;
    direction: "LONG" | "SHORT";
    type: NonNullable<CoachSetup["latestEvent"]>["type"];
    time: number;
    price: number;
    stage: string;
    detail?: string;
  }>;
  keyLevels: Array<{
    label: string;
    price: number;
    kind: "reference" | "support" | "resistance" | "setup";
  }>;
};

function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const multiplier = 2 / (period + 1);
  let value = values.slice(0, period).reduce((sum, item) => sum + item, 0) / period;
  for (const item of values.slice(period)) value = (item - value) * multiplier + value;
  return value;
}

function averageTrueRange(candles: Candle[], period: number): number | null {
  if (candles.length < period + 1) return null;
  const ranges = candles.slice(-period).map((candle, index) => {
    const previous = candles[candles.length - period + index - 1];
    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previous.close),
      Math.abs(candle.low - previous.close)
    );
  });
  return ranges.reduce((sum, value) => sum + value, 0) / ranges.length;
}

function relativeStrengthIndex(closes: number[], period: number): number | null {
  if (closes.length <= period) return null;
  const changes = closes.slice(-period - 1).slice(1).map((close, index) =>
    close - closes[closes.length - period - 1 + index]
  );
  const gains = changes.reduce((sum, value) => sum + Math.max(value, 0), 0) / period;
  const losses = changes.reduce((sum, value) => sum + Math.max(-value, 0), 0) / period;
  if (losses === 0) return gains === 0 ? 50 : 100;
  return 100 - 100 / (1 + gains / losses);
}

export function calculateIndicators(candles: Candle[]): IndicatorSnapshot {
  const closes = candles.map((candle) => candle.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const close = closes.at(-1) ?? null;
  let direction: MarketDirection = "unavailable";

  if (close !== null && ema20 !== null && ema50 !== null) {
    direction = close > ema20 && ema20 > ema50
      ? "bullish"
      : close < ema20 && ema20 < ema50
      ? "bearish"
      : "consolidating";
  }

  const volumes = candles.slice(-21, -1).map((candle) => candle.volume);
  const volumeAverage = volumes.length === 20
    ? volumes.reduce((sum, volume) => sum + volume, 0) / volumes.length
    : null;
  const latestVolume = candles.at(-1)?.volume;

  return {
    direction,
    close,
    ema20,
    ema50,
    ema200,
    rsi14: relativeStrengthIndex(closes, 14),
    atr14: averageTrueRange(candles, 14),
    volumeRatio20: volumeAverage && volumeAverage > 0 && latestVolume !== undefined
      ? latestVolume / volumeAverage
      : null,
    candleCount: candles.length,
  };
}

function pivotIndexes(candles: Candle[], side: "high" | "low"): number[] {
  const indexes: number[] = [];
  for (let index = 2; index < candles.length - 2; index++) {
    let pivot = true;
    for (let offset = 1; offset <= 2; offset++) {
      if (side === "high") {
        pivot &&= candles[index].high > candles[index - offset].high &&
          candles[index].high > candles[index + offset].high;
      } else {
        pivot &&= candles[index].low < candles[index - offset].low &&
          candles[index].low < candles[index + offset].low;
      }
    }
    if (pivot) indexes.push(index);
  }
  return indexes;
}

export function summarizeTimeframe(
  timeframe: TimeframeLabel,
  candles: Candle[],
  timeframeSeconds: number,
  nowSeconds: number,
  error?: string
): TimeframeSnapshot {
  const closed = candles.filter((candle) => candle.time + timeframeSeconds <= nowSeconds);
  const indicators = calculateIndicators(closed);
  const lastClosedTime = closed.at(-1)?.time ?? null;
  return {
    ...indicators,
    timeframe,
    available: closed.length >= 50,
    lastClosedTime,
    stale: lastClosedTime === null ||
      nowSeconds - lastClosedTime > timeframeSeconds * 2,
    ...(error && { error }),
  };
}

export function combineTimeframes(timeframes: TimeframeSnapshot[]): MultiTimeframeContext {
  const directionFor = (frames: TimeframeSnapshot[]): MarketDirection => {
    const directions = frames
      .filter((frame) => frame.available && !frame.stale)
      .map((frame) => frame.direction)
      .filter((direction) => direction === "bullish" || direction === "bearish");
    if (directions.length === 0) return "unavailable";
    const bullish = directions.filter((direction) => direction === "bullish").length;
    const bearish = directions.length - bullish;
    return bullish === bearish ? "consolidating" : bullish > bearish ? "bullish" : "bearish";
  };
  const higherTimeframeDirection = directionFor(
    timeframes.filter((frame) => frame.timeframe === "1h" ||
      frame.timeframe === "4h" || frame.timeframe === "1D")
  );
  const lowerTimeframeDirection = directionFor(
    timeframes.filter((frame) => frame.timeframe === "1m" ||
      frame.timeframe === "5m" || frame.timeframe === "15m")
  );
  return {
    timeframes,
    higherTimeframeDirection,
    lowerTimeframeDirection,
    conflicting: (higherTimeframeDirection === "bullish" ||
      higherTimeframeDirection === "bearish") &&
      (lowerTimeframeDirection === "bullish" ||
        lowerTimeframeDirection === "bearish") &&
      higherTimeframeDirection !== lowerTimeframeDirection,
  };
}

export function buildLocalAnalysis({
  market,
  timeframe,
  candles,
  dailyCandles,
  currentDayCandles = candles,
  context,
  setups,
}: {
  market: string;
  timeframe: string;
  candles: Candle[];
  dailyCandles: Candle[];
  currentDayCandles?: Candle[];
  context: MultiTimeframeContext;
  setups: CoachSetup[];
}): LocalAnalysis {
  const latestClosed = candles.at(-1);
  const indicators = calculateIndicators(candles);
  const direction = indicators.direction;
  const highs = pivotIndexes(candles, "high").map((index) => candles[index].high);
  const lows = pivotIndexes(candles, "low").map((index) => candles[index].low);
  const price = latestClosed?.close ?? null;
  const supportCandidate = price === null
    ? Number.NEGATIVE_INFINITY
    : Math.max(...lows.filter((value) => value < price), Number.NEGATIVE_INFINITY);
  const resistanceCandidate = price === null
    ? Number.POSITIVE_INFINITY
    : Math.min(...highs.filter((value) => value > price), Number.POSITIVE_INFINITY);
  const support = Number.isFinite(supportCandidate) ? supportCandidate : null;
  const resistance = Number.isFinite(resistanceCandidate) ? resistanceCandidate : null;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const timeframeSeconds: Record<string, number> = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1h": 3600,
    "4h": 14_400,
    "6h": 21_600,
    "1D": 86_400,
    "1W": 604_800,
  };
  const timeframeAgeLimit = (timeframeSeconds[timeframe] ?? 300) * 2;
  const todayStart = Math.floor(nowSeconds / 86_400) * 86_400;
  const todayCandles = currentDayCandles.filter((candle) => candle.time >= todayStart);
  const closedDaily = dailyCandles.filter((candle) => candle.time + 86_400 <= nowSeconds);
  const previousDay = closedDaily.at(-1);
  const activeSetup = setups.find((setup) =>
    !["WATCHING", "INVALIDATED", "SETUP STALE", "TARGET REACHED · REASSESS"].includes(setup.stage)
  );
  const invalidationSetup = activeSetup ??
    setups.find((setup) => setup.invalidation !== undefined);

  const approachEvents: Array<
    NonNullable<CoachSetup["latestEvent"]> & { direction: CoachSetup["direction"] }
  > = [];
  const previousClose = candles.at(-2)?.close;
  const approachDistance = indicators.atr14 === null ? null : indicators.atr14 * 0.25;
  if (latestClosed && previousClose !== undefined && approachDistance !== null) {
    for (const setup of setups) {
      if (["INVALIDATED", "SETUP STALE", "TARGET REACHED · REASSESS"].includes(setup.stage)) {
        continue;
      }
      const levels = [
        ...(setup.structureLevel === undefined
          ? []
          : [{ label: `${setup.direction} structure break`, price: setup.structureLevel }]),
        ...(setup.fvg
          ? [{ label: `${setup.direction} FVG`, price: null, low: setup.fvg.low, high: setup.fvg.high }]
          : []),
      ];
      for (const level of levels) {
        const currentDistance = level.price === null
          ? Math.max(level.low - latestClosed.close, 0, latestClosed.close - level.high)
          : Math.abs(latestClosed.close - level.price);
        const previousDistance = level.price === null
          ? Math.max(level.low - previousClose, 0, previousClose - level.high)
          : Math.abs(previousClose - level.price);
        if (currentDistance > approachDistance || previousDistance <= approachDistance) continue;
        const target = level.price ?? (level.low + level.high) / 2;
        approachEvents.push({
          type: "LEVEL APPROACH",
          time: latestClosed.time,
          price: target,
          direction: setup.direction,
          detail: `Price entered within 0.25 ATR of the ${level.label} at ${target.toLocaleString("en-US", { maximumFractionDigits: 6 })}. A nearby price is not confirmation.`,
        });
      }
    }
  }

  const latestEvent = [
    ...setups.flatMap((setup) => setup.latestEvent
      ? [{ ...setup.latestEvent, direction: setup.direction }]
      : []),
    ...approachEvents,
  ].sort((left, right) => right.time - left.time)[0];
  const latestEventIsRecent = latestEvent !== undefined &&
    nowSeconds - latestEvent.time <= timeframeAgeLimit;
  const whatHappened = latestEventIsRecent
    ? latestEvent.detail ??
      `${latestEvent.type} on the ${timeframe} chart at ${latestEvent.price.toLocaleString("en-US", { maximumFractionDigits: 6 })}.`
    : price === null
    ? "No confirmed candle is available yet."
    : `The latest confirmed ${timeframe} close is ${price.toLocaleString("en-US", { maximumFractionDigits: 6 })}; the local EMA structure is ${direction}.`;
  const higher = context.higherTimeframeDirection;
  const whyItMatters = context.conflicting
    ? `The ${timeframe} direction is ${direction}, but the higher-timeframe context is ${higher}; the directions conflict.`
    : `The confirmed-candle EMA structure is ${direction}. This is a descriptive reading, not a prediction.`;

  let whatToWaitFor = "No qualifying liquidity-sweep setup is confirmed. Wait for a sweep, a close through structure, an FVG, then a confirmed retest.";
  let nextKeyLevel = resistance ?? support;
  if (activeSetup) {
    const isLong = activeSetup.direction === "LONG";
    const hasSweep = activeSetup.sweepTime !== undefined;
    const hasBos = activeSetup.bosTime != null;
    const hasFvg = activeSetup.fvg !== null && activeSetup.fvg !== undefined;
    whatToWaitFor = !hasSweep
      ? "Wait for price to sweep a confirmed swing level and close back through it."
      : !hasBos
      ? `Wait for a confirmed close ${isLong ? "above" : "below"} ${activeSetup.structureLevel?.toLocaleString("en-US", { maximumFractionDigits: 6 }) ?? "the structure level"}.`
      : !hasFvg
      ? "A structure break is confirmed. Wait for a three-candle fair-value gap to form."
      : activeSetup.stage === "ENTRY CANDIDATE"
      ? "The pattern has retested its gap. Check the displayed entry, stop and targets; this remains a paper-analysis candidate, not an order."
      : "Wait for price to retest the displayed FVG and close with a confirming reaction.";
    nextKeyLevel = !hasBos
      ? activeSetup.structureLevel ?? activeSetup.liquidityLevel ?? nextKeyLevel
      : activeSetup.fvg?.low ?? nextKeyLevel;
  }

  const scenarioText = (directionName: "LONG" | "SHORT") => {
    const setup = setups.find((item) => item.direction === directionName);
    if (!setup || setup.stage === "WATCHING") {
      const level = directionName === "LONG" ? resistance : support;
      return level === null || level === undefined
        ? "No confirmed setup; wait for a closed-candle liquidity sweep and structure break."
        : `A ${directionName.toLowerCase()} scenario needs a sweep and a confirmed close beyond structure. Nearby reference: ${level.toLocaleString("en-US", { maximumFractionDigits: 6 })}.`;
    }
    return `${setup.stage}: ${setup.explanation}${setup.structureLevel !== undefined ? ` Key structure price ${setup.structureLevel.toLocaleString("en-US", { maximumFractionDigits: 6 })}.` : ""}`;
  };

  const events = setups.flatMap((setup) => setup.latestEvent
    ? [{
        id: `${market}:${timeframe}:${setup.direction}:${setup.latestEvent.type}:${setup.latestEvent.time}`,
        market,
        timeframe,
        direction: setup.direction,
        type: setup.latestEvent.type,
        time: setup.latestEvent.time,
        price: setup.latestEvent.price,
        stage: setup.stage,
        ...(setup.latestEvent.detail && { detail: setup.latestEvent.detail }),
      }]
    : []);
  events.push(...approachEvents.map((event) => ({
    id: `${market}:${timeframe}:${event.time}:${event.type}:${event.price}`,
    market,
    timeframe,
    direction: event.direction,
    type: event.type,
    time: event.time,
    price: event.price,
    stage: "WATCHING",
    ...(event.detail && { detail: event.detail }),
  })));

  const keyLevels = [
    { label: "Previous day high", price: previousDay?.high ?? null, kind: "reference" as const },
    { label: "Previous day low", price: previousDay?.low ?? null, kind: "reference" as const },
    { label: "Current day high", price: todayCandles.length ? Math.max(...todayCandles.map((candle) => candle.high)) : null, kind: "reference" as const },
    { label: "Current day low", price: todayCandles.length ? Math.min(...todayCandles.map((candle) => candle.low)) : null, kind: "reference" as const },
    { label: "Support", price: support, kind: "support" as const },
    { label: "Resistance", price: resistance, kind: "resistance" as const },
    ...setups.flatMap((setup) => [
      { label: `${setup.direction} liquidity`, price: setup.liquidityLevel ?? null, kind: "setup" as const },
      { label: `${setup.direction} structure`, price: setup.structureLevel ?? null, kind: "setup" as const },
      { label: `${setup.direction} invalidation`, price: setup.invalidation ?? null, kind: "setup" as const },
      { label: `${setup.direction} FVG low`, price: setup.fvg?.low ?? null, kind: "setup" as const },
      { label: `${setup.direction} FVG high`, price: setup.fvg?.high ?? null, kind: "setup" as const },
      { label: `${setup.direction} entry low`, price: setup.entryZone?.low ?? null, kind: "setup" as const },
      { label: `${setup.direction} entry high`, price: setup.entryZone?.high ?? null, kind: "setup" as const },
      { label: `${setup.direction} stop loss`, price: setup.stopLoss ?? null, kind: "setup" as const },
      { label: `${setup.direction} TP1`, price: setup.target1 ?? null, kind: "setup" as const },
      { label: `${setup.direction} TP2`, price: setup.target2 ?? null, kind: "setup" as const },
    ]),
  ].filter((item): item is typeof item & { price: number } =>
    item.price !== null && Number.isFinite(item.price)
  );

  return {
    mode: "LOCAL RULE-BASED",
    direction,
    indicators,
    multiTimeframe: context,
    latestClosedTime: latestClosed?.time ?? null,
    currentDayHigh: todayCandles.length ? Math.max(...todayCandles.map((candle) => candle.high)) : null,
    currentDayLow: todayCandles.length ? Math.min(...todayCandles.map((candle) => candle.low)) : null,
    previousDayHigh: previousDay?.high ?? null,
    previousDayLow: previousDay?.low ?? null,
    support,
    resistance,
    whatHappened,
    whyItMatters,
    whatToWaitFor,
    nextKeyLevel,
    longScenario: scenarioText("LONG"),
    shortScenario: scenarioText("SHORT"),
    invalidation: invalidationSetup?.invalidation === undefined
      ? "No active setup invalidation price is available."
      : invalidationSetup.stage === "INVALIDATED"
      ? `The ${invalidationSetup.direction.toLowerCase()} setup was invalidated by a confirmed close beyond ${invalidationSetup.invalidation.toLocaleString("en-US", { maximumFractionDigits: 6 })}.`
      : `The ${invalidationSetup.direction.toLowerCase()} setup is invalidated by a confirmed close beyond ${invalidationSetup.invalidation.toLocaleString("en-US", { maximumFractionDigits: 6 })}.`,
    readiness: activeSetup?.stage === "ENTRY CANDIDATE"
      ? "Entry conditions are detected by the rules. Review and approve any action manually; no real orders are sent."
      : "No entry-ready setup. Wait for each stated condition; no real orders are sent.",
    events,
    keyLevels,
  };
}

function readablePrice(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString("en-US", { maximumFractionDigits: 6 })
    : "not available";
}

export function buildLocalChatReply(question: string, context: unknown): string {
  let marketContext: Record<string, unknown> = {};
  if (typeof context === "string") {
    try {
      const parsed: unknown = JSON.parse(context);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        marketContext = parsed as Record<string, unknown>;
      }
    } catch {
      marketContext = {};
    }
  } else if (context && typeof context === "object" && !Array.isArray(context)) {
    marketContext = context as Record<string, unknown>;
  }

  const latest = marketContext.latestAnalysis &&
      typeof marketContext.latestAnalysis === "object"
    ? marketContext.latestAnalysis as Record<string, unknown>
    : {};
  const setups = Array.isArray(marketContext.setups) ? marketContext.setups : [];
  const lowerQuestion = question.toLowerCase();
  const matches = setups.filter((setup): setup is Record<string, unknown> =>
    Boolean(setup) && typeof setup === "object" && !Array.isArray(setup)
  );
  const setupText = matches.map((setup) => {
    const prices = [
      `liquidity ${readablePrice(setup.liquidityLevel)}`,
      `structure ${readablePrice(setup.structureLevel)}`,
      `invalidation ${readablePrice(setup.invalidation)}`,
      `entry zone ${readablePrice((setup.entryZone as Record<string, unknown> | undefined)?.low)}–${readablePrice((setup.entryZone as Record<string, unknown> | undefined)?.high)}`,
      `stop ${readablePrice(setup.stopLoss)}`,
      `TP1 ${readablePrice(setup.target1)}`,
      `TP2 ${readablePrice(setup.target2)}`,
    ].join(", ");
    return `${String(setup.direction)}: ${String(setup.stage)}. ${String(setup.explanation)} ${prices}.`;
  }).join("\n");

  if (lowerQuestion.includes("wait") || lowerQuestion.includes("confirm") ||
      lowerQuestion.includes("next") || lowerQuestion.includes("trigger")) {
    return `LOCAL RULE-BASED MODE — ${String(latest.whatToWaitFor ?? "A current local analysis is not available.")}\nNext reference: ${readablePrice(latest.nextKeyLevel)}. ${String(latest.invalidation ?? "")}`;
  }
  if (lowerQuestion.includes("invalid") || lowerQuestion.includes("stop loss") ||
      lowerQuestion.includes("stop-loss")) {
    return `LOCAL RULE-BASED MODE — ${String(latest.invalidation ?? "No invalidation level is available.")}\n${setupText || "No scanner setup details are available."}`;
  }
  if (lowerQuestion.includes("long") || lowerQuestion.includes("short") ||
      lowerQuestion.includes("setup") || lowerQuestion.includes("entry")) {
    return `LOCAL RULE-BASED MODE — Long scenario: ${String(latest.longScenario ?? "unavailable")}\nShort scenario: ${String(latest.shortScenario ?? "unavailable")}\n${setupText || "No scanner setup details are available."}\n${String(latest.readiness ?? "No readiness assessment is available.")}`;
  }
  return `LOCAL RULE-BASED MODE — ${String(latest.whatHappened ?? "No local market commentary is available.")}\n${String(latest.whyItMatters ?? "")}\n${String(latest.readiness ?? "")}\n${setupText || "No scanner setup details are available."}`;
}

export function buildLocalNewsBrief(market: string, headlines: Array<{ title: string; source: string }>): string {
  const themes = [
    { label: "interest rates and central banks", terms: ["rate", "fed", "central bank", "inflation", "yield"] },
    { label: "regulation and policy", terms: ["regulation", "sec", "law", "policy", "government"] },
    { label: "fund flows and institutions", terms: ["etf", "fund", "institution", "investment", "inflow", "outflow"] },
    { label: "security and exchange activity", terms: ["hack", "security", "exchange", "exploit", "outage"] },
    { label: "company and technology activity", terms: ["launch", "company", "technology", "upgrade", "partnership"] },
  ];
  const text = headlines.map((headline) => headline.title.toLowerCase()).join(" ");
  const matched = themes
    .map((theme) => ({
      ...theme,
      count: theme.terms.reduce((count, term) =>
        count + (text.match(new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))?.length ?? 0), 0),
    }))
    .filter((theme) => theme.count > 0)
    .sort((left, right) => right.count - left.count)
    .slice(0, 3);
  const headlineList = headlines.slice(0, 3)
    .map((headline) => `“${headline.title}” (${headline.source})`)
    .join("; ");
  const themeText = matched.length
    ? `Headline text contains references to ${matched.map((theme) => theme.label).join(", ")}.`
    : "No recurring predefined topic was detected in the supplied headlines.";
  return `${market} local headline scan: ${themeText} Headlines received: ${headlineList}. This is a mechanical keyword grouping of headline metadata only—not a summary of full articles, a verified event, evidence of market impact, or a trade signal. Open the linked publishers to verify details.`;
}
