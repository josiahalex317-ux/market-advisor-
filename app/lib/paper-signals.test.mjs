import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPaperSignals } from "./paper-signals.ts";

const makeCandles = (closes, startTime, overrides = {}) =>
  closes.map((close, index) => {
    const time = startTime + index * 60;
    const adjusted = overrides[index] || {};
    return {
      time,
      open: adjusted.open ?? close,
      high: adjusted.high ?? close + 0.5,
      low: adjusted.low ?? close - 0.5,
      close,
      volume: 1,
    };
  });

test("EMA pullback requires a closed candle to reclaim EMA 20 in trend", () => {
  const closes = Array.from({ length: 85 }, (_, index) => 100 + index * 0.2);
  closes[83] = 112.5;
  closes[84] = 117;
  const candles = makeCandles(closes, 1_000, {
    83: { low: 112, high: 113 },
    84: { low: 116.5, high: 117.5 },
  });

  const signals = buildPaperSignals(candles, 60, [], 1_000 + 85 * 60);

  assert.ok(signals.some((signal) => signal.strategy === "ema-pullback"));
});

test("RSI reversal requires a cross back above 30 and a higher close", () => {
  const closes = [
    ...Array(54).fill(100),
    ...Array.from({ length: 14 }, (_, index) => 99 - index),
    85,
    92,
  ];
  const candles = makeCandles(closes, 2_000, {
    [closes.length - 2]: { low: 85.5, high: 86.5 },
    [closes.length - 1]: { open: 86, low: 85.5, high: 92.5 },
  });

  const signals = buildPaperSignals(
    candles,
    60,
    [],
    2_000 + closes.length * 60
  );

  assert.ok(signals.some((signal) => signal.strategy === "rsi-reversal"));
});

test("liquidity retest paper signal needs a closed candle inside its entry zone", () => {
  const candles = makeCandles(Array(52).fill(100), 3_000);
  const signalTime = candles.at(-1).time;
  const setup = {
    direction: "LONG",
    stage: "ENTRY CANDIDATE",
    retestTime: signalTime,
    entryZone: { low: 99, high: 101 },
    stopLoss: 98,
    target1: 102,
  };

  const signals = buildPaperSignals(
    candles,
    60,
    [setup],
    3_000 + candles.length * 60
  );

  assert.ok(signals.some((signal) => signal.strategy === "liquidity-retest"));

  const incompleteCandleSignals = buildPaperSignals(
    candles,
    60,
    [setup],
    signalTime + 30
  );
  assert.deepEqual(incompleteCandleSignals, []);
});
