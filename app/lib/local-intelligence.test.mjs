import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeMarketStructure,
  buildLocalChatReply,
  buildLocalAnalysis,
  buildLocalNewsBrief,
  calculateIndicators,
  combineTimeframes,
  evaluateSetupQuality,
  summarizeTimeframe,
} from "./local-intelligence.ts";

const makeCandles = (count, start, step = 0.25) =>
  Array.from({ length: count }, (_, index) => {
    const close = 100 + index * step;
    return {
      time: start + index * 60,
      open: close - 0.1,
      high: close + 0.5,
      low: close - 0.5,
      close,
      volume: 10 + index,
    };
  });

const makeStructureCandles = () =>
  Array.from({ length: 60 }, (_, index) => ({
    time: index * 60,
    open: 103,
    high: 104,
    low: 102,
    close: 103,
    volume: 10,
  }));

test("local indicators calculate EMA, RSI, ATR, and relative volume from supplied candles", () => {
  const result = calculateIndicators(makeCandles(220, 1_000));
  assert.equal(result.direction, "bullish");
  assert.ok(result.ema20 > result.ema50);
  assert.ok(result.ema200 > 0);
  assert.ok(result.rsi14 > 50);
  assert.ok(result.atr14 > 0);
  assert.ok(result.volumeRatio20 > 0);
});

test("timeframe summaries ignore the still-open candle", () => {
  const now = 50_000;
  const closed = makeCandles(60, now - 60 * 60);
  closed.push({
    time: now,
    open: 1,
    high: 9_999,
    low: 0.5,
    close: 9_000,
    volume: 1_000_000,
  });

  const summary = summarizeTimeframe("1m", closed, 60, now);
  assert.equal(summary.candleCount, 60);
  assert.equal(summary.lastClosedTime, now - 60);
  assert.equal(summary.close, closed[59].close);
  assert.equal(summary.available, true);
});

test("multi-timeframe context flags a lower/higher timeframe conflict", () => {
  const snapshot = (timeframe, direction) => ({
    timeframe,
    available: true,
    stale: false,
    lastClosedTime: 100,
    direction,
    close: 100,
    ema20: 100,
    ema50: 99,
    ema200: null,
    rsi14: 50,
    atr14: 1,
    volumeRatio20: null,
    candleCount: 100,
  });
  const result = combineTimeframes([
    snapshot("5m", "bullish"),
    snapshot("1h", "bearish"),
    snapshot("4h", "bearish"),
    snapshot("1D", "bearish"),
  ]);
  assert.equal(result.lowerTimeframeDirection, "bullish");
  assert.equal(result.higherTimeframeDirection, "bearish");
  assert.equal(result.conflicting, true);
});

test("market structure labels HH/HL and bounds internal liquidity inside the 50-candle range", () => {
  const candles = makeStructureCandles();
  for (const [index, high] of [[10, 105], [20, 107], [45, 109], [52, 111]]) {
    candles[index].high = high;
  }
  for (const [index, low] of [[15, 95], [25, 97], [47, 99], [54, 101]]) {
    candles[index].low = low;
  }
  candles[59] = { ...candles[59], open: 105, high: 106, low: 104, close: 105 };

  const structure = analyzeMarketStructure(candles, 1);

  assert.equal(structure.highSequence, "HH");
  assert.equal(structure.lowSequence, "HL");
  assert.equal(structure.swingPattern, "Higher highs + higher lows");
  assert.equal(structure.externalLiquidityHigh, 111);
  assert.equal(structure.externalLiquidityLow, 95);
  assert.equal(structure.internalLiquidityHigh, 109);
  assert.equal(structure.internalLiquidityLow, 101);
  assert.equal(structure.valueZone, "premium");
  assert.deepEqual(structure.swingPoints, [
    { time: 52 * 60, price: 111, label: "HH" },
    { time: 54 * 60, price: 101, label: "HL" },
  ]);
});

test("market structure identifies LH/LL and equal swing levels", () => {
  const candles = makeStructureCandles();
  for (const [index, high] of [[10, 111], [20, 109], [45, 107], [52, 105]]) {
    candles[index].high = high;
  }
  for (const [index, low] of [[15, 101], [25, 99], [47, 97], [54, 95]]) {
    candles[index].low = low;
  }
  candles[59] = { ...candles[59], open: 101, high: 102, low: 100, close: 101 };

  const bearish = analyzeMarketStructure(candles, 1);
  assert.equal(bearish.highSequence, "LH");
  assert.equal(bearish.lowSequence, "LL");
  assert.equal(bearish.swingPattern, "Lower highs + lower lows");
  assert.equal(bearish.valueZone, "discount");

  candles[45].high = 105;
  candles[52].high = 105.05;
  candles[47].low = 95;
  candles[54].low = 95.05;
  const equalLevels = analyzeMarketStructure(candles, 1);
  assert.equal(equalLevels.highSequence, "EQH");
  assert.equal(equalLevels.lowSequence, "EQL");
  assert.equal(equalLevels.equalHigh, 105.025);
  assert.equal(equalLevels.equalLow, 95.025);
});

test("complete setup quality requires manual review and never recommends entry", () => {
  const quality = evaluateSetupQuality({
    direction: "LONG",
    stage: "ENTRY CANDIDATE",
    explanation: "Confirmed retest.",
    sweepTime: 100,
    bosTime: 200,
    bosType: "BOS",
    fvg: { low: 98, high: 100 },
    retestTime: 300,
    entryZone: { low: 98, high: 100 },
    stopLoss: 96,
    target1: 104,
  }, { direction: "bullish", volumeRatio20: 1.2 }, "bullish");

  assert.equal(quality.score, 100);
  assert.equal(quality.decision, "REVIEW MANUALLY");
  assert.ok(quality.components.every((component) => component.passed));
});

test("high setup score cannot override a missing FVG retest confirmation", () => {
  const quality = evaluateSetupQuality({
    direction: "LONG",
    stage: "WAITING FOR RETEST",
    explanation: "Waiting for the FVG retest.",
    sweepTime: 100,
    bosTime: 200,
    bosType: "BOS",
    fvg: { low: 98, high: 100 },
    entryZone: { low: 98, high: 100 },
    stopLoss: 96,
    target1: 104,
  }, { direction: "bullish", volumeRatio20: 1.2 }, "bullish");

  assert.equal(quality.score, 70);
  assert.equal(quality.decision, "WAIT");
  assert.equal(quality.components.find((component) => component.key === "retest").passed, false);
  assert.equal(quality.components.find((component) => component.key === "entry-confirmation").passed, false);
});

test("level approach is emitted once on a confirmed close entering the 0.25 ATR zone", () => {
  const now = Math.floor(Date.now() / 300) * 300;
  const candles = makeCandles(60, now - 60 * 300, 0);
  candles.forEach((candle, index) => {
    candle.time = now - 60 * 300 + index * 300;
  });
  candles[58].close = 100;
  candles[58].open = 100;
  candles[58].high = 101;
  candles[58].low = 99;
  candles[59].close = 100.1;
  candles[59].open = 100;
  candles[59].high = 101;
  candles[59].low = 99;
  const analysis = buildLocalAnalysis({
    market: "BTC-USD",
    timeframe: "5m",
    candles,
    dailyCandles: [],
    currentDayCandles: candles,
    context: combineTimeframes([]),
    setups: [{
      direction: "LONG",
      stage: "BOS CONFIRMED",
      explanation: "Waiting for a gap.",
      structureLevel: 100.35,
      latestEvent: null,
    }],
  });
  assert.equal(analysis.events.length, 1);
  assert.equal(analysis.events[0].type, "LEVEL APPROACH");
  assert.match(analysis.events[0].detail, /0\.25 ATR/);
});

test("local chat identifies its deterministic mode and uses supplied analysis values", () => {
  const reply = buildLocalChatReply("What should I wait for?", {
    latestAnalysis: {
      whatToWaitFor: "Wait for a confirmed close above 102.",
      nextKeyLevel: 102,
      invalidation: "Invalid below 98.",
    },
    setups: [],
  });
  assert.doesNotMatch(reply, /LOCAL RULE-BASED MODE/);
  assert.match(reply, /confirmed close above 102/);
  assert.match(reply, /Invalid below 98/);
});

test("local headline grouping discloses keyword-only limits", () => {
  const brief = buildLocalNewsBrief("BTC-USD", [
    { title: "Fed signals rate decision", source: "Publisher" },
  ]);
  assert.match(brief, /interest rates and central banks/);
  assert.match(brief, /keyword grouping/);
  assert.match(brief, /a verified event/);
});
