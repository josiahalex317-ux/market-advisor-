import assert from "node:assert/strict";
import { test } from "node:test";
import { inferTickSide, summarizeFlow } from "./market-flow.ts";

test("tick-rule side follows price changes and carries the prior side on ties", () => {
  assert.equal(inferTickSide(null, 100, null), null);
  assert.equal(inferTickSide(100, 101, null), "buy");
  assert.equal(inferTickSide(101, 100, "buy"), "sell");
  assert.equal(inferTickSide(100, 100, "sell"), "sell");
});

test("five-minute flow summary ignores stale and invalid prints", () => {
  const now = 1_000_000;
  const summary = summarizeFlow([
    { at: now - 60_000, side: "buy", notional: 300 },
    { at: now - 30_000, side: "sell", notional: 100 },
    { at: now - 400_000, side: "buy", notional: 900 },
    { at: now, side: "sell", notional: -1 },
  ], now);

  assert.equal(summary.buyNotional, 300);
  assert.equal(summary.sellNotional, 100);
  assert.equal(summary.totalNotional, 400);
  assert.equal(summary.pressurePercent, 50);
  assert.equal(summary.tradeCount, 2);
});
