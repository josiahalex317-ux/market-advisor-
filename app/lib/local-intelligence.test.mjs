import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildLocalChatReply,
  buildLocalAnalysis,
  buildLocalNewsBrief,
  calculateIndicators,
  combineTimeframes,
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
  assert.match(reply, /LOCAL RULE-BASED MODE/);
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
