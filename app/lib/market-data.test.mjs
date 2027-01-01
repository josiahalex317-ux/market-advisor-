import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aggregateCandles,
  countMissingCandles,
  getCandleBucketStart,
  getVestMarketInterval,
  getMarketTimeframe,
  parseVestKline,
} from "./market-data.ts";

const candle = (time, open, high, low, close, volume) => ({
  time,
  open,
  high,
  low,
  close,
  volume,
});

test("30-minute candles aggregate OHLCV in chronological order", () => {
  const candles = [
    candle(1800, 12, 14, 11, 13, 4),
    candle(300, 10, 13, 9, 12, 2),
    candle(0, 9, 11, 8, 10, 1),
  ];

  assert.deepEqual(aggregateCandles(candles, 1800), [
    candle(0, 9, 13, 8, 12, 3),
    candle(1800, 12, 14, 11, 13, 4),
  ]);
});

test("weekly candle buckets begin Monday at 00:00 UTC", () => {
  const sunday = Date.parse("2026-12-27T18:00:00Z") / 1000;
  const monday = Date.parse("2026-12-28T00:00:00Z") / 1000;

  assert.equal(getCandleBucketStart(sunday, 604800), monday - 604800);
  assert.equal(getCandleBucketStart(monday, 604800), monday);
});

test("supported intervals resolve and candle gaps are counted", () => {
  assert.equal(getMarketTimeframe(1800)?.seconds, 1800);
  assert.equal(getMarketTimeframe(14400)?.seconds, 14400);
  assert.equal(getMarketTimeframe(604800)?.seconds, 604800);

  assert.equal(
    countMissingCandles([
      candle(0, 1, 1, 1, 1, 1),
      candle(120, 1, 1, 1, 1, 1),
      candle(300, 1, 1, 1, 1, 1),
    ], 60),
    3
  );
});

test("Vest intervals map to exchange resolutions and klines use seconds", () => {
  assert.equal(getVestMarketInterval(60), "1m");
  assert.equal(getVestMarketInterval(604800), "1w");
  assert.deepEqual(
    parseVestKline([1798764180000, "10.5", "12", "9", "11", "4.25"]),
    candle(1798764180, 10.5, 12, 9, 11, 4.25)
  );
  assert.equal(
    parseVestKline([1798764180000, "10", "9", "8", "9", "1"]),
    null
  );
});
