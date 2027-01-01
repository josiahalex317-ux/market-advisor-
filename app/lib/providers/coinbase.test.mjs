import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchCoinbaseCandles,
  getCoinbaseGranularity,
  isCoinbaseProduct,
} from "./coinbase.ts";

test("Coinbase spot allowlist and intervals use supported exchange granularity", () => {
  assert.equal(isCoinbaseProduct("BTC-USD"), true);
  assert.equal(isCoinbaseProduct("ETH-USD"), true);
  assert.equal(isCoinbaseProduct("SOL-USD"), true);
  assert.equal(isCoinbaseProduct("BTC-PERP"), false);
  assert.equal(getCoinbaseGranularity(300), 300);
  assert.equal(getCoinbaseGranularity(1800), 300);
});

test("Coinbase candle history maps and sorts the BTC-USD spot candles", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify([
      [1_700_000_300, 99, 102, 100, 101, 2],
      [1_700_000_000, 98, 101, 99, 100, 1],
    ]), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  try {
    const candles = await fetchCoinbaseCandles("BTC-USD", 300);
    assert.match(requestedUrl, /products\/BTC-USD\/candles\?granularity=300$/);
    assert.deepEqual(candles.map((candle) => candle.time), [
      1_700_000_000,
      1_700_000_300,
    ]);
    assert.equal(candles[0].close, 100);
    assert.equal(candles[1].volume, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
