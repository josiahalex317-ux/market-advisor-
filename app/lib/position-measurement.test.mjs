import assert from "node:assert/strict";
import { test } from "node:test";
import { calculatePositionMetrics } from "./position-measurement.ts";

test("long measurement derives size, dollar risk, rewards, and R multiples", () => {
  const result = calculatePositionMetrics("LONG", {
    entry: "100",
    stopLoss: "98",
    target1: "104",
    target2: "106",
    target3: "110",
    accountSize: "10000",
    riskPercent: "1",
  });
  assert.equal(result.riskDollars, 100);
  assert.equal(result.quantity, 50);
  assert.equal(result.accountRiskPercent, 1);
  assert.deepEqual(result.targetResults, [
    { price: 104, dollars: 200, ratio: 2 },
    { price: 106, dollars: 300, ratio: 3 },
    { price: 110, dollars: 500, ratio: 5 },
  ]);
});

test("short measurement accepts only a stop above entry and targets below", () => {
  const valid = calculatePositionMetrics("SHORT", {
    entry: "100",
    stopLoss: "102",
    target1: "96",
    target2: "94",
    target3: "90",
    accountSize: "10000",
    riskPercent: "0.5",
  });
  assert.equal(valid.riskDollars, 50);
  assert.equal(valid.quantity, 25);
  assert.equal(valid.targetResults[0].ratio, 2);

  assert.equal(calculatePositionMetrics("SHORT", {
    entry: "100",
    stopLoss: "98",
    target1: "96",
    target2: "",
    target3: "",
    accountSize: "10000",
    riskPercent: "1",
  }), null);
});
