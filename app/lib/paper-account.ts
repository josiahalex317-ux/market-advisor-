import type { PaperSignal, PaperSignalStrategy } from "./paper-signals";

export const PAPER_STARTING_BALANCE = 10_000;
export const PAPER_RISK_FRACTION = 0.01;
export const PAPER_MAX_OPEN_POSITIONS = 3;
export const PAPER_DAILY_RESULT_LIMIT = 2;
export const PAPER_MAX_DRAWDOWN = 0.5;

export type PaperDirection = "LONG" | "SHORT";
export type PaperCloseReason = "stop-loss" | "take-profit" | "drawdown-reset";

export type PaperPosition = {
  id: string;
  signalId: string;
  strategy: PaperSignalStrategy;
  market: string;
  direction: PaperDirection;
  entry: number;
  stopLoss: number;
  targetPrice: number;
  quantity: number;
  openedAt: string;
  cycleNumber: number;
};

export type ClosedPaperPosition = PaperPosition & {
  exit: number;
  closedAt: string;
  pnl: number;
  closeReason: PaperCloseReason;
};

export type PaperAccountCycle = {
  id: string;
  startedAt: string;
  endedAt: string;
  endingEquity: number;
  netPnl: number;
  peakEquity: number;
  closedTradeCount: number;
  reason: "50% drawdown";
};

export type PaperEquityPoint = {
  at: string;
  equity: number;
};

export type PaperAccount = {
  cash: number;
  positions: PaperPosition[];
  closedTrades: ClosedPaperPosition[];
  cycles: PaperAccountCycle[];
  processedSignalIds: string[];
  markPrices: Record<string, number>;
  equityHistory: PaperEquityPoint[];
  highWatermark: number;
  cycleNumber: number;
  cycleStartedAt: string;
};

export type PaperDailyResults = {
  wins: number;
  losses: number;
  paused: boolean;
};

export type PaperStrategyResult = {
  strategy: PaperSignalStrategy;
  trades: number;
  wins: number;
  losses: number;
  pnl: number;
};

export type PaperChartSummary = {
  equity: number;
  cash: number;
  realizedPnl: number;
  openPnl: number;
  openPositions: number;
  autoTrading: boolean;
  strategies: PaperStrategyResult[];
  positions: PaperPosition[];
};

export type PersonalPaperTrade = {
  id?: string;
  pnl: number;
  closedAt: string;
};

export type PersonalPaperSummary = {
  startingBalance: number;
  equity: number;
  peakEquity: number;
  maxDrawdownPct: number;
  closedTradeCount: number;
};

const directionSign = (direction: PaperDirection) =>
  direction === "LONG" ? 1 : -1;

export function getPersonalPaperSummary(
  trades: PersonalPaperTrade[]
): PersonalPaperSummary {
  let equity = PAPER_STARTING_BALANCE;
  let peakEquity = equity;
  let maxDrawdownPct = 0;
  const chronological = [...trades].sort((left, right) =>
    left.closedAt.localeCompare(right.closedAt) ||
    (left.id ?? "").localeCompare(right.id ?? "")
  );

  for (const trade of chronological) {
    equity += trade.pnl;
    peakEquity = Math.max(peakEquity, equity);
    if (peakEquity > 0) {
      maxDrawdownPct = Math.max(
        maxDrawdownPct,
        ((peakEquity - equity) / peakEquity) * 100
      );
    }
  }

  return {
    startingBalance: PAPER_STARTING_BALANCE,
    equity,
    peakEquity,
    maxDrawdownPct,
    closedTradeCount: trades.length,
  };
}

export function createPaperAccount(now = new Date().toISOString()): PaperAccount {
  return {
    cash: PAPER_STARTING_BALANCE,
    positions: [],
    closedTrades: [],
    cycles: [],
    processedSignalIds: [],
    markPrices: {},
    equityHistory: [{ at: now, equity: PAPER_STARTING_BALANCE }],
    highWatermark: PAPER_STARTING_BALANCE,
    cycleNumber: 1,
    cycleStartedAt: now,
  };
}

export function paperPositionPnl(
  position: Pick<PaperPosition, "direction" | "entry" | "quantity">,
  price: number
) {
  return (price - position.entry) * position.quantity * directionSign(position.direction);
}

export function getPaperEquity(account: PaperAccount) {
  return (
    account.cash +
    account.positions.reduce((value, position) => {
      const markPrice = account.markPrices[position.market] ?? position.entry;
      return (
        value +
        position.entry * position.quantity +
        paperPositionPnl(position, markPrice)
      );
    }, 0)
  );
}

export function getPaperOpenPnl(account: PaperAccount) {
  return account.positions.reduce((value, position) => {
    const markPrice = account.markPrices[position.market] ?? position.entry;
    return value + paperPositionPnl(position, markPrice);
  }, 0);
}

function localDateKey(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getPaperDailyResults(
  closedTrades: ClosedPaperPosition[],
  now = new Date()
): PaperDailyResults {
  const today = localDateKey(now);
  const todayTrades = closedTrades.filter(
    (trade) => localDateKey(trade.closedAt) === today
  );
  const wins = todayTrades.filter((trade) => trade.pnl > 0).length;
  const losses = todayTrades.filter((trade) => trade.pnl < 0).length;

  return {
    wins,
    losses,
    paused:
      wins >= PAPER_DAILY_RESULT_LIMIT ||
      losses >= PAPER_DAILY_RESULT_LIMIT,
  };
}

export function getPaperStrategyResults(
  trades: ClosedPaperPosition[]
): PaperStrategyResult[] {
  const strategies: PaperSignalStrategy[] = [
    "ema-pullback",
    "liquidity-retest",
    "rsi-reversal",
  ];

  return strategies.map((strategy) => {
    const results = trades.filter((trade) => trade.strategy === strategy);
    return {
      strategy,
      trades: results.length,
      wins: results.filter((trade) => trade.pnl > 0).length,
      losses: results.filter((trade) => trade.pnl < 0).length,
      pnl: results.reduce((sum, trade) => sum + trade.pnl, 0),
    };
  });
}

function closePosition(
  account: PaperAccount,
  position: PaperPosition,
  exit: number,
  closeReason: PaperCloseReason,
  now: string
) {
  const pnl = paperPositionPnl(position, exit);
  const closedTrade: ClosedPaperPosition = {
    ...position,
    exit,
    closedAt: now,
    pnl,
    closeReason,
  };

  account.cash += position.entry * position.quantity + pnl;
  account.positions = account.positions.filter((item) => item.id !== position.id);
  account.closedTrades = [closedTrade, ...account.closedTrades];
}

function validSignalForPrice(signal: PaperSignal, price: number) {
  return (
    Number.isFinite(price) &&
    price > 0 &&
    Number.isFinite(signal.stopLoss) &&
    Number.isFinite(signal.targetPrice) &&
    (signal.direction === "LONG"
      ? signal.stopLoss < price && signal.targetPrice > price
      : signal.targetPrice < price && signal.stopLoss > price)
  );
}

export function updatePaperAccount(
  previous: PaperAccount,
  input: {
    market: string;
    price: number;
    signals: PaperSignal[];
    enabledStrategies: PaperSignalStrategy[];
    autoTrading: boolean;
    allowEntries: boolean;
    now?: Date;
  }
): PaperAccount {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  if (!Number.isFinite(input.price) || input.price <= 0) return previous;

  const account: PaperAccount = {
    ...previous,
    positions: [...previous.positions],
    closedTrades: [...previous.closedTrades],
    cycles: [...previous.cycles],
    processedSignalIds: [...previous.processedSignalIds],
    markPrices: { ...previous.markPrices, [input.market]: input.price },
    equityHistory: [...previous.equityHistory],
  };

  for (const position of [...account.positions]) {
    if (position.market !== input.market) continue;

    const stopHit =
      position.direction === "LONG"
        ? input.price <= position.stopLoss
        : input.price >= position.stopLoss;
    const targetHit =
      position.direction === "LONG"
        ? input.price >= position.targetPrice
        : input.price <= position.targetPrice;

    if (stopHit) {
      closePosition(account, position, position.stopLoss, "stop-loss", nowIso);
    } else if (targetHit) {
      closePosition(account, position, position.targetPrice, "take-profit", nowIso);
    }
  }

  const dailyResults = getPaperDailyResults(account.closedTrades, now);
  const canMonitorEveryOpenPosition = account.positions.every(
    (position) => position.market === input.market
  );
  if (
    input.autoTrading &&
    input.allowEntries &&
    !dailyResults.paused &&
    canMonitorEveryOpenPosition
  ) {
    for (const signal of input.signals) {
      const signalId = [
        input.market,
        signal.strategy,
        signal.direction,
        signal.signalCandleTime,
      ].join(":");
      if (account.processedSignalIds.includes(signalId)) continue;

      account.processedSignalIds.push(signalId);
      if (!input.enabledStrategies.includes(signal.strategy)) continue;
      if (account.positions.length >= PAPER_MAX_OPEN_POSITIONS) continue;
      if (!validSignalForPrice(signal, input.price)) continue;
      if (
        account.positions.some(
          (position) =>
            position.market === input.market &&
            position.strategy === signal.strategy
        )
      ) {
        continue;
      }

      const equity = getPaperEquity(account);
      const riskPerUnit = Math.abs(input.price - signal.stopLoss);
      const riskBudget = equity * PAPER_RISK_FRACTION;
      const quantity = Math.min(
        riskBudget / riskPerUnit,
        equity / PAPER_MAX_OPEN_POSITIONS / input.price,
        account.cash / input.price
      );
      if (!Number.isFinite(quantity) || quantity <= 0) continue;

      const position: PaperPosition = {
        id: signalId,
        signalId,
        strategy: signal.strategy,
        market: input.market,
        direction: signal.direction,
        entry: input.price,
        stopLoss: signal.stopLoss,
        targetPrice: signal.targetPrice,
        quantity,
        openedAt: nowIso,
        cycleNumber: account.cycleNumber,
      };
      account.cash -= position.entry * position.quantity;
      account.positions.push(position);
    }
  }

  const equity = getPaperEquity(account);
  account.highWatermark = Math.max(account.highWatermark, equity);
  let resetEquity: number | null = null;
  if (equity <= account.highWatermark * (1 - PAPER_MAX_DRAWDOWN)) {
    const positionsBeforeReset = [...account.positions];
    for (const position of positionsBeforeReset) {
      closePosition(
        account,
        position,
        account.markPrices[position.market] ?? position.entry,
        "drawdown-reset",
        nowIso
      );
    }

    const endingEquity = account.cash;
    account.equityHistory.push({ at: nowIso, equity: endingEquity });
    resetEquity = PAPER_STARTING_BALANCE;
    account.cycles.push({
      id: `${account.cycleNumber}-${now.getTime()}`,
      startedAt: account.cycleStartedAt,
      endedAt: nowIso,
      endingEquity,
      netPnl: endingEquity - PAPER_STARTING_BALANCE,
      peakEquity: account.highWatermark,
      closedTradeCount: account.closedTrades.filter(
        (trade) => trade.cycleNumber === account.cycleNumber
      ).length,
      reason: "50% drawdown",
    });
    account.cash = PAPER_STARTING_BALANCE;
    account.highWatermark = PAPER_STARTING_BALANCE;
    account.cycleNumber += 1;
    account.cycleStartedAt = nowIso;
  }

  const stateChanged =
    account.positions.length !== previous.positions.length ||
    account.closedTrades.length !== previous.closedTrades.length ||
    account.cycles.length !== previous.cycles.length;
  const lastEquityPoint = account.equityHistory.at(-1);
  const sampleDue =
    !lastEquityPoint ||
    now.getTime() - Date.parse(lastEquityPoint.at) >= 5 * 60 * 1000;
  if (resetEquity !== null) {
    account.equityHistory.push({ at: nowIso, equity: resetEquity });
  } else if (stateChanged || sampleDue) {
    account.equityHistory.push({
      at: nowIso,
      equity: getPaperEquity(account),
    });
  }
  account.equityHistory = account.equityHistory.slice(-3000);
  account.processedSignalIds = account.processedSignalIds.slice(-1000);
  return account;
}

export function isPaperAccount(value: unknown): value is PaperAccount {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const account = value as Record<string, unknown>;

  const isPosition = (candidate: unknown): candidate is PaperPosition => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      return false;
    }
    const position = candidate as Record<string, unknown>;
    return (
      typeof position.id === "string" &&
      typeof position.signalId === "string" &&
      (position.strategy === "ema-pullback" ||
        position.strategy === "liquidity-retest" ||
        position.strategy === "rsi-reversal") &&
      typeof position.market === "string" &&
      (position.direction === "LONG" || position.direction === "SHORT") &&
      typeof position.entry === "number" &&
      Number.isFinite(position.entry) &&
      typeof position.stopLoss === "number" &&
      Number.isFinite(position.stopLoss) &&
      typeof position.targetPrice === "number" &&
      Number.isFinite(position.targetPrice) &&
      typeof position.quantity === "number" &&
      Number.isFinite(position.quantity) &&
      position.quantity > 0 &&
      typeof position.openedAt === "string" &&
      typeof position.cycleNumber === "number"
    );
  };
  const isClosedTrade = (candidate: unknown) => {
    if (!isPosition(candidate)) return false;
    const trade = candidate as Record<string, unknown>;
    return (
      typeof trade.exit === "number" &&
      Number.isFinite(trade.exit) &&
      typeof trade.closedAt === "string" &&
      typeof trade.pnl === "number" &&
      Number.isFinite(trade.pnl) &&
      (trade.closeReason === "stop-loss" ||
        trade.closeReason === "take-profit" ||
        trade.closeReason === "drawdown-reset")
    );
  };

  return (
    typeof account.cash === "number" &&
    Number.isFinite(account.cash) &&
    Array.isArray(account.positions) &&
    account.positions.every(isPosition) &&
    Array.isArray(account.closedTrades) &&
    account.closedTrades.every(isClosedTrade) &&
    Array.isArray(account.cycles) &&
    account.cycles.every((cycle) => {
      if (!cycle || typeof cycle !== "object" || Array.isArray(cycle)) {
        return false;
      }
      const item = cycle as Record<string, unknown>;
      return (
        typeof item.id === "string" &&
        typeof item.startedAt === "string" &&
        typeof item.endedAt === "string" &&
        typeof item.endingEquity === "number" &&
        Number.isFinite(item.endingEquity) &&
        typeof item.netPnl === "number" &&
        Number.isFinite(item.netPnl) &&
        typeof item.peakEquity === "number" &&
        Number.isFinite(item.peakEquity) &&
        typeof item.closedTradeCount === "number" &&
        item.reason === "50% drawdown"
      );
    }) &&
    Array.isArray(account.processedSignalIds) &&
    account.processedSignalIds.every((id) => typeof id === "string") &&
    !!account.markPrices &&
    typeof account.markPrices === "object" &&
    !Array.isArray(account.markPrices) &&
    Object.values(account.markPrices).every(
      (price) => typeof price === "number" && Number.isFinite(price)
    ) &&
    Array.isArray(account.equityHistory) &&
    account.equityHistory.every((point) => {
      if (!point || typeof point !== "object" || Array.isArray(point)) {
        return false;
      }
      const item = point as Record<string, unknown>;
      return (
        typeof item.at === "string" &&
        Number.isFinite(Date.parse(item.at)) &&
        typeof item.equity === "number" &&
        Number.isFinite(item.equity)
      );
    }) &&
    typeof account.highWatermark === "number" &&
    Number.isFinite(account.highWatermark) &&
    typeof account.cycleNumber === "number" &&
    Number.isInteger(account.cycleNumber) &&
    account.cycleNumber > 0 &&
    typeof account.cycleStartedAt === "string"
  );
}
