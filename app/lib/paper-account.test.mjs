import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assessPaperSignal,
  createPaperAccount,
  getPaperDailyResults,
  getPaperEquity,
  getPersonalPaperSummary,
  getPaperStrategyResults,
  isPaperAccount,
  updatePaperAccount,
} from "./paper-account.ts";

const signal = (overrides = {}) => ({
  strategy: "ema-pullback",
  direction: "LONG",
  signalCandleTime: 1_000,
  referencePrice: 100,
  stopLoss: 99,
  targetPrice: 103,
  ...overrides,
});

test("personal paper ledger starts at $10,000 and tracks its own drawdown", () => {
  const summary = getPersonalPaperSummary([
    { pnl: -300, closedAt: "2026-01-02T00:00:00.000Z" },
    { pnl: 100, closedAt: "2026-01-01T00:00:00.000Z" },
  ]);
  assert.equal(summary.startingBalance, 10_000);
  assert.equal(summary.equity, 9_800);
  assert.equal(summary.peakEquity, 10_100);
  assert.ok(Math.abs(summary.maxDrawdownPct - (300 / 10_100) * 100) < 1e-10);
  assert.equal(summary.closedTradeCount, 2);
});

test("paper entries size by 1% account risk and only process a signal once", () => {
  const now = new Date("2026-12-31T12:00:00Z");
  const opened = updatePaperAccount(createPaperAccount(now.toISOString()), {
    market: "BTC-USD",
    price: 100,
    signals: [signal()],
    enabledStrategies: ["ema-pullback"],
    autoTrading: true,
    allowEntries: true,
    now,
  });

  assert.equal(opened.positions.length, 1);
  assert.ok(Math.abs(opened.positions[0].quantity - 100 / 3) < 1e-8);
  assert.ok(Math.abs(opened.cash - 6_666.666666666667) < 1e-8);
  assert.equal(getPaperEquity(opened), 10_000);

  const repeated = updatePaperAccount(opened, {
    market: "BTC-USD",
    price: 100,
    signals: [signal()],
    enabledStrategies: ["ema-pullback"],
    autoTrading: true,
    allowEntries: true,
    now,
  });
  assert.equal(repeated.positions.length, 1);
});

test("long and short positions close at their stop or target and record P&L", () => {
  const now = new Date("2026-12-31T12:00:00Z");
  const shortSignal = signal({
    strategy: "rsi-reversal",
    direction: "SHORT",
    signalCandleTime: 2_000,
    stopLoss: 101,
    targetPrice: 97,
  });
  let account = updatePaperAccount(createPaperAccount(now.toISOString()), {
    market: "BTC-USD",
    price: 100,
    signals: [signal(), shortSignal],
    enabledStrategies: ["ema-pullback", "rsi-reversal"],
    autoTrading: true,
    allowEntries: true,
    now,
  });

  assert.equal(account.positions.length, 2);
  account = updatePaperAccount(account, {
    market: "BTC-USD",
    price: 103,
    signals: [],
    enabledStrategies: ["ema-pullback"],
    autoTrading: false,
    allowEntries: false,
    now: new Date("2026-12-31T12:01:00Z"),
  });

  assert.equal(account.positions.length, 0);
  assert.equal(account.closedTrades.length, 2);
  const longTrade = account.closedTrades.find((trade) => trade.direction === "LONG");
  const shortTrade = account.closedTrades.find((trade) => trade.direction === "SHORT");
  assert.equal(longTrade.pnl, longTrade.quantity * 3);
  assert.equal(shortTrade.pnl, shortTrade.quantity * -1);
  assert.deepEqual(
    getPaperDailyResults(account.closedTrades, now),
    { wins: 1, losses: 1, paused: false }
  );
  assert.equal(getPaperStrategyResults(account.closedTrades)[0].pnl, longTrade.pnl);
  assert.equal(getPaperStrategyResults(account.closedTrades)[2].pnl, shortTrade.pnl);
});

test("two daily wins or losses pause new entries", () => {
  const now = new Date("2026-12-31T12:00:00Z");
  let winAccount = createPaperAccount(now.toISOString());
  for (const [index, outcome] of [103, 103].entries()) {
    winAccount = updatePaperAccount(winAccount, {
      market: "BTC-USD",
      price: 100,
      signals: [signal({ signalCandleTime: 3_000 + index * 120 })],
      enabledStrategies: ["ema-pullback"],
      autoTrading: true,
      allowEntries: true,
      now: new Date(now.getTime() + index * 120_000),
    });
    winAccount = updatePaperAccount(winAccount, {
      market: "BTC-USD",
      price: outcome,
      signals: [],
      enabledStrategies: ["ema-pullback"],
      autoTrading: true,
      allowEntries: true,
      now: new Date(now.getTime() + (index * 120_000) + 60_000),
    });

    assert.equal(
      getPaperDailyResults(winAccount.closedTrades, now).paused,
      index === 1
    );
  }

  const pausedAfterWins = updatePaperAccount(winAccount, {
    market: "BTC-USD",
    price: 100,
    signals: [signal({ signalCandleTime: 4_000 })],
    enabledStrategies: ["ema-pullback"],
    autoTrading: true,
    allowEntries: true,
    now: new Date(now.getTime() + 10 * 60 * 60 * 1000),
  });
  assert.equal(pausedAfterWins.positions.length, 0);

  let lossAccount = createPaperAccount(now.toISOString());
  for (const [index, outcome] of [99, 99].entries()) {
    lossAccount = updatePaperAccount(lossAccount, {
      market: "BTC-USD",
      price: 100,
      signals: [signal({ signalCandleTime: 5_000 + index * 120 })],
      enabledStrategies: ["ema-pullback"],
      autoTrading: true,
      allowEntries: true,
      now: new Date(now.getTime() + index * 120_000),
    });
    lossAccount = updatePaperAccount(lossAccount, {
      market: "BTC-USD",
      price: outcome,
      signals: [],
      enabledStrategies: ["ema-pullback"],
      autoTrading: true,
      allowEntries: true,
      now: new Date(now.getTime() + (index * 120_000) + 60_000),
    });
  }
  assert.deepEqual(
    getPaperDailyResults(lossAccount.closedTrades, now),
    { wins: 0, losses: 2, paused: true }
  );
});

test("configured drawdown records a breach without replenishing the account", () => {
  const now = new Date("2026-12-31T12:00:00Z");
  const account = createPaperAccount(now.toISOString(), 1_000);
  account.cash = 939;

  const breached = updatePaperAccount(account, {
    market: "BTC-USD",
    price: 100,
    signals: [],
    enabledStrategies: [],
    autoTrading: true,
    allowEntries: false,
    maxDrawdownAmount: 60,
    drawdownMode: "static",
    now,
  });

  assert.equal(breached.drawdownBreached, true);
  assert.equal(breached.cycles.length, 1);
  assert.equal(breached.cycles[0].reason, "max drawdown limit");
  assert.equal(breached.cycles[0].endingEquity, 939);
  assert.equal(breached.cash, 939);
  assert.equal(breached.startingBalance, 1_000);
});

test("paper entries use the selected evaluation risk and minimum reward-to-risk", () => {
  const now = new Date("2026-12-31T12:00:00Z");
  const account = createPaperAccount(now.toISOString(), 1_000);
  const skipped = updatePaperAccount(account, {
    market: "BTC-PERP",
    price: 100,
    signals: [signal({ targetPrice: 101 })],
    enabledStrategies: ["ema-pullback"],
    autoTrading: true,
    allowEntries: true,
    riskFraction: 0.005,
    maxDrawdownAmount: 60,
    drawdownMode: "static",
    minimumRewardRisk: 1.5,
    now,
  });
  assert.equal(skipped.positions.length, 0);

  const opened = updatePaperAccount(account, {
    market: "BTC-PERP",
    price: 100,
    signals: [signal()],
    enabledStrategies: ["ema-pullback"],
    autoTrading: true,
    allowEntries: true,
    riskFraction: 0.005,
    maxDrawdownAmount: 60,
    drawdownMode: "static",
    minimumRewardRisk: 1.5,
    now,
  });
  const position = opened.positions[0];
  assert.ok(
    position.quantity * (position.targetPrice - position.entry) >= 10 - 1e-8
  );
  assert.ok(
    Math.abs(
      (position.targetPrice - position.entry) /
        (position.entry - position.stopLoss) -
        3
    ) < 1e-10
  );
});

test("the paper bot skips trades below 3R or below $10 projected profit", () => {
  const now = new Date("2026-12-31T12:00:00Z");
  const account = createPaperAccount(now.toISOString(), 1_000);
  const twoR = assessPaperSignal(account, {
    market: "BTC-PERP",
    price: 100,
    signal: signal({ targetPrice: 102 }),
    riskFraction: 0.01,
  });
  assert.equal(twoR.plan, null);
  assert.match(twoR.reason, /requires at least 3R/);

  const underTen = assessPaperSignal(account, {
    market: "BTC-PERP",
    price: 100,
    signal: signal(),
    riskFraction: 0.0025,
  });
  assert.equal(underTen.plan, null);
  assert.match(underTen.reason, /skips targets below \$10/);
  const skippedAccount = updatePaperAccount(account, {
    market: "BTC-PERP",
    price: 100,
    signals: [signal()],
    enabledStrategies: ["ema-pullback"],
    autoTrading: true,
    allowEntries: true,
    riskFraction: 0.0025,
    now,
  });
  assert.equal(skippedAccount.lastDecision.result, "skipped");
  assert.match(skippedAccount.lastDecision.reason, /skips targets below \$10/);
  assert.equal(isPaperAccount(skippedAccount), true);

  const legacyAccount = { ...account };
  delete legacyAccount.lastDecision;
  assert.equal(isPaperAccount(legacyAccount), true);

  const viable = assessPaperSignal(account, {
    market: "BTC-PERP",
    price: 100,
    signal: signal(),
    riskFraction: 0.005,
  });
  assert.ok(viable.plan);
  assert.ok(viable.plan.rewardRisk >= 3);
  assert.ok(viable.plan.rewardDollars >= 10 - 1e-8);
});

test("the paper bot stops adding risk after the selected evaluation goal is met", () => {
  const now = new Date("2026-12-31T12:00:00Z");
  const account = createPaperAccount(now.toISOString(), 1_000);
  account.cash = 1_200;
  const updated = updatePaperAccount(account, {
    market: "BTC-PERP",
    price: 100,
    signals: [signal()],
    enabledStrategies: ["ema-pullback"],
    autoTrading: true,
    allowEntries: true,
    maxDrawdownAmount: 60,
    drawdownMode: "static",
    profitTargetAmount: 200,
    now,
  });
  assert.equal(updated.positions.length, 0);
});
