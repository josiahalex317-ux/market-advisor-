import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchAlpacaStockCandles,
  getAlpacaTimeframe,
} from "./alpaca-market-data.ts";

test("Alpaca intervals map to supported feed bars", () => {
  assert.equal(getAlpacaTimeframe(60), "1Min");
  assert.equal(getAlpacaTimeframe(300), "5Min");
  assert.equal(getAlpacaTimeframe(14400), "1Hour");
  assert.equal(getAlpacaTimeframe(86400), "1Day");
});

test("Alpaca IEX candles are authorized, validated, and sorted", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.APCA_API_KEY_ID;
  const originalSecret = process.env.APCA_API_SECRET_KEY;
  let requestUrl = "";
  let requestHeaders = new Headers();
  process.env.APCA_API_KEY_ID = "test-key-id";
  process.env.APCA_API_SECRET_KEY = "test-secret-key";
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input);
    requestHeaders = new Headers(init?.headers);
    return new Response(JSON.stringify({
      bars: [
        { t: "2026-01-02T15:05:00.456789Z", o: 102, h: 104, l: 101, c: 103, v: 250 },
        { t: "2026-01-02T15:00:00Z", o: 100, h: 103, l: 99, c: 102, v: 300 },
      ],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  try {
    const candles = await fetchAlpacaStockCandles("AAPL", 300);
    assert.match(requestUrl, /stocks\/AAPL\/bars\?timeframe=5Min/);
    assert.match(requestUrl, /feed=iex/);
    assert.equal(requestHeaders.get("APCA-API-KEY-ID"), "test-key-id");
    assert.equal(requestHeaders.get("APCA-API-SECRET-KEY"), "test-secret-key");
    assert.deepEqual(candles.map((candle) => candle.close), [102, 103]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.APCA_API_KEY_ID;
    else process.env.APCA_API_KEY_ID = originalKey;
    if (originalSecret === undefined) delete process.env.APCA_API_SECRET_KEY;
    else process.env.APCA_API_SECRET_KEY = originalSecret;
  }
});
