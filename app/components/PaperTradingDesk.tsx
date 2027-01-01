"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { MarketSnapshot } from "./MarketChart";
import {
  enforceMinimumRewardRisk,
  PAPER_STRATEGIES,
  type PaperSignal,
  type PaperSignalStrategy,
} from "../lib/paper-signals";
import {
  createPaperAccount,
  assessPaperSignal,
  getPersonalPaperSummary,
  getPaperDailyResults,
  getPaperEquity,
  getPaperOpenPnl,
  getPaperStrategyResults,
  isPaperAccount,
  PAPER_DAILY_RESULT_LIMIT,
  PAPER_MAX_OPEN_POSITIONS,
  PAPER_MIN_PROFIT_TARGET,
  PAPER_STARTING_BALANCE,
  updatePaperAccount,
  type PaperAccount,
  type PaperChartSummary,
  type PaperDirection,
} from "../lib/paper-account";
import type { JournalTrade } from "../lib/trading-profile";
import { getFundedAccountKey, getMaxDrawdownAmount, type FundedAccountPlan } from "../lib/funded-accounts";

type ManualTrade = {
  id: string;
  market: string;
  direction: PaperDirection;
  quantity: number;
  entry: number;
  exit: number;
  fees: number;
  pnl: number;
  openedAt: string;
  closedAt: string;
  notes: string;
};

type Props = {
  accountPlan: FundedAccountPlan;
  enabledStrategies: PaperSignalStrategy[];
  onEnabledStrategiesChange: (strategies: PaperSignalStrategy[]) => void;
  market: string;
  snapshot: MarketSnapshot | null;
  signals: PaperSignal[];
  journalTrades: JournalTrade[];
  scannerAvailable: boolean;
  scannerStale: boolean;
  onSummaryChange: (summary: PaperChartSummary) => void;
};

const formatMoney = (value: number) =>
  value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });

function isManualTrade(value: unknown): value is ManualTrade {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const trade = value as Record<string, unknown>;

  return (
    typeof trade.id === "string" &&
    typeof trade.market === "string" &&
    (trade.direction === "LONG" || trade.direction === "SHORT") &&
    typeof trade.quantity === "number" &&
    Number.isFinite(trade.quantity) &&
    typeof trade.entry === "number" &&
    Number.isFinite(trade.entry) &&
    typeof trade.exit === "number" &&
    Number.isFinite(trade.exit) &&
    typeof trade.fees === "number" &&
    Number.isFinite(trade.fees) &&
    typeof trade.pnl === "number" &&
    Number.isFinite(trade.pnl) &&
    typeof trade.openedAt === "string" &&
    typeof trade.closedAt === "string" &&
    typeof trade.notes === "string"
  );
}

function startOfLocalWeek(now: Date) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

export default function PaperTradingDesk({
  accountPlan,
  enabledStrategies,
  onEnabledStrategiesChange,
  market,
  snapshot,
  signals,
  scannerAvailable,
  scannerStale,
  journalTrades,
  onSummaryChange,
}: Props) {
  const accountKey = getFundedAccountKey(accountPlan);
  const accountStorageKey = `ma-paper-account:${accountKey}`;
  const profitTargetAmount = accountPlan.program === "evaluation"
    ? accountPlan.startingBalance * accountPlan.profitTargetPercent / 100
    : null;
  const [account, setAccount] = useState<PaperAccount>(() =>
    createPaperAccount(new Date().toISOString(), accountPlan.startingBalance)
  );
  const [manualTrades, setManualTrades] = useState<ManualTrade[]>([]);
  const [autoTrading, setAutoTrading] = useState(true);
  const [storageReady, setStorageReady] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const accountRef = useRef(account);
  const [manualDirection, setManualDirection] = useState<PaperDirection>("LONG");
  const [manualQuantity, setManualQuantity] = useState("");
  const [manualEntry, setManualEntry] = useState("");
  const [manualExit, setManualExit] = useState("");
  const [manualFees, setManualFees] = useState("0");
  const [manualNotes, setManualNotes] = useState("");
  const [manualTradeError, setManualTradeError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const botSignals = useMemo(
    () => enforceMinimumRewardRisk(signals, accountPlan.minimumRewardRisk),
    [accountPlan.minimumRewardRisk, signals]
  );

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    try {
      const savedAccount = localStorage.getItem(accountStorageKey);
      if (savedAccount) {
        const parsed: unknown = JSON.parse(savedAccount);
        if (
          isPaperAccount(parsed) &&
          parsed.startingBalance === accountPlan.startingBalance
        ) {
          setAccount(parsed);
        } else {
          console.warn("Saved evaluation paper account was invalid and has been ignored.");
        }
      }

      const savedTrades = localStorage.getItem("ma-personal-book");
      if (savedTrades) {
        const parsed: unknown = JSON.parse(savedTrades);
        if (Array.isArray(parsed) && parsed.every(isManualTrade)) {
          setManualTrades(parsed);
        } else {
          console.warn("Saved personal trade book was invalid and has been ignored.");
        }
      }

      const savedPreferences = localStorage.getItem("ma-paper-preferences");
      if (savedPreferences) {
        const parsed: unknown = JSON.parse(savedPreferences);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const preferences = parsed as Record<string, unknown>;
          if (typeof preferences.autoTrading === "boolean") {
            setAutoTrading(preferences.autoTrading);
          }
          if (
            Array.isArray(preferences.enabledStrategies) &&
            preferences.enabledStrategies.every((strategy) =>
              PAPER_STRATEGIES.some((item) => item.id === strategy)
            )
          ) {
            onEnabledStrategiesChange(preferences.enabledStrategies);
          } else if (preferences.enabledStrategies !== undefined) {
            console.warn("Saved paper strategy preferences were invalid and have been ignored.");
          }
        }
      }
    } catch (error) {
      console.error("Could not restore paper trading data:", error);
    } finally {
      setStorageReady(true);
    }
  }, [accountPlan.startingBalance, accountStorageKey, onEnabledStrategiesChange]);

  useEffect(() => {
    if (!storageReady) return;
    accountRef.current = account;
  }, [account, storageReady]);

  useEffect(() => {
    if (!storageReady) return;
    const saveAccount = () => {
      try {
        localStorage.setItem(accountStorageKey, JSON.stringify(accountRef.current));
      } catch (error) {
        console.error("Could not save paper account:", error);
      }
    };
    const interval = window.setInterval(saveAccount, 5000);
    return () => {
      window.clearInterval(interval);
      saveAccount();
    };
  }, [accountStorageKey, storageReady]);

  useEffect(() => {
    if (!storageReady) return;
    try {
      localStorage.setItem("ma-personal-book", JSON.stringify(manualTrades));
    } catch (error) {
      console.error("Could not save personal trade book:", error);
    }
  }, [manualTrades, storageReady]);

  useEffect(() => {
    if (!storageReady) return;
    try {
      localStorage.setItem(
        "ma-paper-preferences",
        JSON.stringify({ autoTrading, enabledStrategies })
      );
    } catch (error) {
      console.error("Could not save paper trading preferences:", error);
    }
  }, [autoTrading, enabledStrategies, storageReady]);

  useEffect(() => {
    if (!storageReady || !snapshot || snapshot.market !== market) return;

    setAccount((current) =>
      updatePaperAccount(current, {
        market,
        price: snapshot.price,
        signals: botSignals,
        enabledStrategies,
        autoTrading,
        allowEntries:
          autoTrading &&
          snapshot.feed === "live" &&
          scannerAvailable &&
          !scannerStale,
        riskFraction: accountPlan.riskPerTradePercent / 100,
        maxDrawdownAmount: getMaxDrawdownAmount(accountPlan),
        drawdownMode: accountPlan.drawdownMode,
        minimumRewardRisk: accountPlan.minimumRewardRisk,
        profitTargetAmount,
      })
    );
  }, [
    autoTrading,
    accountPlan,
    profitTargetAmount,
    enabledStrategies,
    market,
    scannerAvailable,
    scannerStale,
    botSignals,
    snapshot,
    storageReady,
  ]);

  const dailyResults = useMemo(
    () => getPaperDailyResults(account.closedTrades, new Date(now)),
    [account.closedTrades, now]
  );
  const strategyResults = useMemo(
    () => getPaperStrategyResults(account.closedTrades),
    [account.closedTrades]
  );
  const realizedPnl = account.closedTrades.reduce((sum, trade) => sum + trade.pnl, 0);
  const openPnl = getPaperOpenPnl(account);
  const equity = getPaperEquity(account);
  const profitGoalReached =
    profitTargetAmount !== null &&
    equity >= accountPlan.startingBalance + profitTargetAmount;
  const openPositionOnOtherMarket = account.positions.some(
    (position) => position.market !== market
  );
  const paperBotActive =
    autoTrading &&
    !account.drawdownBreached &&
    !profitGoalReached &&
    !dailyResults.paused &&
    !openPositionOnOtherMarket &&
    scannerAvailable &&
    !scannerStale &&
    snapshot?.feed === "live" &&
    enabledStrategies.length > 0;
  const summary = useMemo<PaperChartSummary>(
    () => ({
      accountKey,
      startingBalance: account.startingBalance,
      equity,
      highWatermark: account.highWatermark,
      drawdownBreached: account.drawdownBreached,
      profitGoalReached,
      cash: account.cash,
      realizedPnl,
      openPnl,
      openPositions: account.positions.length,
      autoTrading: paperBotActive,
      strategies: strategyResults,
      positions: account.positions,
    }),
    [
      account.cash,
      account.drawdownBreached,
      account.highWatermark,
      accountKey,
      account.startingBalance,
      profitGoalReached,
      account.positions.length,
      account.positions,
      autoTrading,
      dailyResults.paused,
      enabledStrategies.length,
      equity,
      openPositionOnOtherMarket,
      openPnl,
      paperBotActive,
      realizedPnl,
      scannerAvailable,
      scannerStale,
      snapshot?.feed,
      strategyResults,
    ]
  );

  useEffect(() => {
    onSummaryChange(summary);
  }, [onSummaryChange, summary]);

  const equityChart = useMemo(() => {
    const points = account.equityHistory.slice(-2500);
    if (points.length < 2) return null;

    const values = points.map((point) => point.equity);
    const minimum = Math.min(...values);
    const maximum = Math.max(...values);
    const span = maximum - minimum;
    const first = points[0];
    const last = points[points.length - 1];
    const chartPoints = points.map((point, index) => {
      const x = 10 + (index / (points.length - 1)) * 700;
      const y =
        span === 0
          ? 75
          : 15 + ((maximum - point.equity) / span) * 120;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    return {
      points: chartPoints.join(" "),
      first,
      last,
      minimum,
      maximum,
      rising: last.equity >= first.equity,
    };
  }, [account.equityHistory]);

  const weekStart = startOfLocalWeek(new Date(now));
  const weeklyPaperTrades = account.closedTrades.filter(
    (trade) => new Date(trade.closedAt) >= weekStart
  );
  const weeklyManualTrades = manualTrades.filter(
    (trade) => new Date(trade.closedAt) >= weekStart
  );
  const weeklyJournalTrades = journalTrades.filter(
    (trade) => trade.id >= weekStart.getTime()
  );
  const weeklyStrategyResults = getPaperStrategyResults(weeklyPaperTrades);
  const rankedWeeklyStrategies = weeklyStrategyResults
    .filter((result) => result.trades > 0)
    .sort((left, right) => left.pnl - right.pnl);
  const bestWeeklyStrategy = rankedWeeklyStrategies.at(-1);
  const weakestWeeklyStrategy = rankedWeeklyStrategies[0];
  const weeklyBotPnl = weeklyPaperTrades.reduce((sum, trade) => sum + trade.pnl, 0);
  const weeklyPersonalPnl = weeklyManualTrades.reduce(
    (sum, trade) => sum + trade.pnl,
    0
  );
  const weeklyJournalUnitDelta = weeklyJournalTrades.reduce(
    (sum, trade) => sum + trade.pnl,
    0
  );
  const allTimePersonalPnl = manualTrades.reduce(
    (sum, trade) => sum + trade.pnl,
    0
  );
  const personalAccount = useMemo(
    () => getPersonalPaperSummary(manualTrades),
    [manualTrades]
  );
  const allTimeJournalUnitDelta = journalTrades.reduce(
    (sum, trade) => sum + trade.pnl,
    0
  );
  const allTimeCombinedPnl = realizedPnl + openPnl + allTimePersonalPnl;
  const combinedWeeklyPnl = weeklyBotPnl + weeklyPersonalPnl;
  const currentDrawdown =
    account.highWatermark > 0
      ? Math.max(0, ((account.highWatermark - equity) / account.highWatermark) * 100)
      : 0;
  const statusText = account.drawdownBreached
    ? "Account drawdown breached · bot stopped"
    : profitGoalReached
    ? "Profit goal reached · new entries stopped"
    : !autoTrading
    ? "Paper bot paused by you"
    : dailyResults.paused
      ? "Daily limit reached · resumes tomorrow"
      : openPositionOnOtherMarket
        ? "Select an open position's market to resume"
        : enabledStrategies.length === 0
          ? "Enable a strategy to start paper trading"
          : scannerStale || !scannerAvailable
            ? "Waiting for fresh scanner data"
            : snapshot?.feed !== "live"
              ? "Waiting for live quote"
              : "Paper bot active · live quote";
  const nextCandidate = botSignals.find((signal) => {
    if (!enabledStrategies.includes(signal.strategy)) return false;
    const signalId = [
      market,
      signal.strategy,
      signal.direction,
      signal.signalCandleTime,
    ].join(":");
    return !account.processedSignalIds.includes(signalId);
  });
  const candidateStrategy = nextCandidate
    ? PAPER_STRATEGIES.find((strategy) => strategy.id === nextCandidate.strategy)
    : undefined;
  const candidatePosition = nextCandidate
    ? account.positions.find(
        (position) =>
          position.market === market &&
          position.strategy === nextCandidate.strategy
      )
    : undefined;
  const candidateAssessment = nextCandidate && snapshot?.market === market
    ? candidatePosition
      ? {
          plan: null,
          reason: "This strategy already has an open position in this market.",
        }
      : account.positions.length >= PAPER_MAX_OPEN_POSITIONS
        ? {
            plan: null,
            reason: "The open-position limit is reached; the bot will wait for a slot.",
          }
        : assessPaperSignal(account, {
            market,
            price: snapshot.price,
            signal: nextCandidate,
            riskFraction: accountPlan.riskPerTradePercent / 100,
            minimumRewardRisk: accountPlan.minimumRewardRisk,
          })
    : null;
  const lastDecision = account.lastDecision;
  const canMonitorOpenPositions =
    !openPositionOnOtherMarket &&
    snapshot?.feed === "live" &&
    snapshot.market === market;
  const pausedNextAction = account.positions.length
    ? canMonitorOpenPositions
      ? "Open trades remain monitored at their stop or target."
      : "Open trades need a live quote on their market before automatic exits can be monitored."
    : "No new entry will be opened until the blocker clears.";
  const botNextAction = !paperBotActive
    ? `${statusText}. ${pausedNextAction}`
    : account.positions.length
      ? `Monitor ${account.positions.length} open position${account.positions.length === 1 ? "" : "s"} and exit at its stop or target. New setups still need to pass the entry filters.`
      : nextCandidate
        ? candidateAssessment?.plan
          ? `Evaluate ${nextCandidate.direction} ${candidateStrategy?.label ?? nextCandidate.strategy} at the live quote; the position is sized to the account risk cap.`
          : candidateAssessment?.reason ?? "Waiting for a live quote to evaluate this candidate."
      : lastDecision?.market === market && lastDecision.result === "skipped"
        ? `Wait for the next completed-candle signal. The last setup was skipped: ${lastDecision.reason}`
        : "Wait for the next completed-candle strategy signal; the bot does not chase intrabar moves.";
  const botViewReason = nextCandidate
    ? `${candidateStrategy?.entryRule ?? "Rule-based setup"} ${candidateAssessment?.reason ?? "Waiting for a live quote before checking risk and reward."}`
    : account.positions.length
      ? account.positions.map((position) => {
          const strategy = PAPER_STRATEGIES.find(
            (item) => item.id === position.strategy
          );
          return `${strategy?.label ?? position.strategy}: ${strategy?.exitRule ?? "Hold only until stop or target."}`;
        }).join(" ")
      : lastDecision
        ? `Last decision · ${lastDecision.market} · ${lastDecision.result}: ${lastDecision.reason} Entry ${formatMoney(lastDecision.entryPrice)}, stop ${formatMoney(lastDecision.stopLoss)}, target ${formatMoney(lastDecision.targetPrice)}.`
      : `The bot requires a live quote, a completed-candle setup, at least 1:${accountPlan.minimumRewardRisk} reward:risk, and a projected target of $${PAPER_MIN_PROFIT_TARGET} or more.`;

  function deleteSelectedAccountHistory() {
    try {
      localStorage.removeItem(accountStorageKey);
      const freshAccount = createPaperAccount(
        new Date().toISOString(),
        accountPlan.startingBalance
      );
      accountRef.current = freshAccount;
      setAccount(freshAccount);
      setConfirmDelete(false);
    } catch (error) {
      console.error("Could not delete the selected paper account history:", error);
    }
  }

  function saveManualTrade(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = Number(manualQuantity);
    const entry = Number(manualEntry);
    const exit = Number(manualExit);
    const fees = Number(manualFees);
    if (
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(entry) ||
      entry <= 0 ||
      !Number.isFinite(exit) ||
      exit <= 0 ||
      !Number.isFinite(fees) ||
      fees < 0
    ) {
      setManualTradeError("Enter a positive quantity and valid prices and fees.");
      return;
    }

    const pnl =
      (manualDirection === "LONG" ? exit - entry : entry - exit) * quantity -
      fees;
    if (entry * quantity > personalAccount.equity) {
      setManualTradeError("Position notional exceeds the personal paper account balance; leverage is not simulated.");
      return;
    }
    if (personalAccount.equity + pnl < 0) {
      setManualTradeError("This simulated loss would exceed the personal paper account balance.");
      return;
    }
    setManualTradeError("");
    const now = new Date().toISOString();
    setManualTrades((current) => [
      {
        id: `${Date.now()}-${current.length}`,
        market,
        direction: manualDirection,
        quantity,
        entry,
        exit,
        fees,
        pnl,
        openedAt: now,
        closedAt: now,
        notes: manualNotes.trim(),
      },
      ...current,
    ]);
    setManualQuantity("");
    setManualEntry("");
    setManualExit("");
    setManualFees("0");
    setManualNotes("");
  }

  return (
    <section id="analytics" className="paper-desk panel">
      <div className="desk-heading">
        <div>
          <div className="eyebrow">SIMULATION ONLY · SELECTED FUNDED ACCOUNT SIZE</div>
          <h3>Evaluation paper account</h3>
          <p>
            Automated entries and exits use the enabled rule-based strategies,
            fresh scanner signals, and live chart quotes while this dashboard is
            open. Bot equity starts at {formatMoney(accountPlan.startingBalance)}
            for this selected account. History is saved separately per size in
            this browser; no real orders are sent.
          </p>
        </div>
        <div className={`bot-status ${paperBotActive ? "running" : "paused"}`}>
          <span className="bot-status-dot" />
          {statusText}
        </div>
      </div>

      <div className="account-metrics">
        <div><small>SIMULATED EQUITY</small><strong>{formatMoney(equity)}</strong></div>
        <div><small>AVAILABLE CASH</small><strong>{formatMoney(account.cash)}</strong></div>
        <div><small>SEPARATE JOURNAL EQUITY</small><strong>{formatMoney(personalAccount.equity)}</strong></div>
        <div><small>PERSONAL MAX DRAWDOWN</small><strong>{personalAccount.maxDrawdownPct.toFixed(2)}%</strong></div>
        <div>
          <small>BOT REALIZED P&amp;L</small>
          <strong className={realizedPnl >= 0 ? "positive" : "negative"}>
            {realizedPnl >= 0 ? "+" : ""}{formatMoney(realizedPnl)}
          </strong>
        </div>
        <div>
          <small>OPEN P&amp;L</small>
          <strong className={openPnl >= 0 ? "positive" : "negative"}>
            {openPnl >= 0 ? "+" : ""}{formatMoney(openPnl)}
          </strong>
        </div>
        <div>
          <small>YOUR MANUAL P&amp;L</small>
          <strong className={allTimePersonalPnl >= 0 ? "positive" : "negative"}>
            {allTimePersonalPnl >= 0 ? "+" : ""}{formatMoney(allTimePersonalPnl)}
          </strong>
        </div>
        <div>
          <small>COMBINED P&amp;L</small>
          <strong className={allTimeCombinedPnl >= 0 ? "positive" : "negative"}>
            {allTimeCombinedPnl >= 0 ? "+" : ""}{formatMoney(allTimeCombinedPnl)}
          </strong>
        </div>
        <div>
          <small>EXISTING JOURNAL · UNIT DELTA</small>
          <strong className={allTimeJournalUnitDelta >= 0 ? "positive" : "negative"}>
            {allTimeJournalUnitDelta >= 0 ? "+" : ""}{formatMoney(allTimeJournalUnitDelta)}
          </strong>
        </div>
        <div><small>OPEN POSITIONS</small><strong>{account.positions.length} / {PAPER_MAX_OPEN_POSITIONS}</strong></div>
        <div><small>DRAWDOWN BREACHES</small><strong>{account.cycles.length}</strong></div>
      </div>

      <div className="equity-chart-panel">
        <div className="subheading">
          <h4>Account progression</h4>
          <span>Paper equity · sampled every 5 minutes and at trade events</span>
        </div>
        {equityChart ? (
          <>
            <svg
              className="equity-chart"
              viewBox="0 0 720 160"
              role="img"
              aria-label={`Paper equity progression from ${formatMoney(equityChart.first.equity)} to ${formatMoney(equityChart.last.equity)}`}
            >
              <path d="M10 15H710M10 75H710M10 135H710" className="equity-grid" />
              <polyline
                points={equityChart.points}
                className={equityChart.rising ? "equity-line rising" : "equity-line falling"}
              />
            </svg>
            <div className="equity-chart-legend">
              <span>Low {formatMoney(equityChart.minimum)}</span>
              <span>Start {formatMoney(equityChart.first.equity)}</span>
              <span>Now {formatMoney(equityChart.last.equity)}</span>
              <span>High {formatMoney(equityChart.maximum)}</span>
              <span>
                {new Date(equityChart.first.at).toLocaleDateString()} –{" "}
                {new Date(equityChart.last.at).toLocaleDateString()}
              </span>
            </div>
          </>
        ) : (
          <p className="empty-note">
            Progression will chart after the next 5-minute sample or paper trade.
          </p>
        )}
      </div>

      <div className="bot-controls">
        <label className="auto-toggle">
          <input
            type="checkbox"
            checked={autoTrading}
            onChange={(event) => setAutoTrading(event.target.checked)}
          />
          Auto paper-trade
        </label>
        <span className="control-help">
          Risk capped at {accountPlan.riskPerTradePercent}% per trade ·
          minimum 1:{accountPlan.minimumRewardRisk} reward:risk · skip targets under{" "}
          {formatMoney(PAPER_MIN_PROFIT_TARGET)} · pause after{" "}
          {PAPER_DAILY_RESULT_LIMIT} wins or losses · stop at the selected
          account&apos;s {formatMoney(getMaxDrawdownAmount(accountPlan))} drawdown floor
        </span>
      </div>

      <section className="bot-view" aria-label="Paper bot current decision">
        <div className="subheading">
          <h4>Bot&apos;s view · {market}</h4>
          <span>Current action and decision rules</span>
        </div>
        <div className="bot-view-grid">
          <article>
            <small>NEXT ACTION</small>
            <p>{botNextAction}</p>
          </article>
          <article>
            <small>WHY / SETUP CHECK</small>
            <p>{botViewReason}</p>
            {nextCandidate && candidateAssessment?.plan && (
              <div className="bot-candidate-metrics">
                <span>Entry {formatMoney(snapshot?.price ?? nextCandidate.referencePrice)}</span>
                <span>Stop {formatMoney(nextCandidate.stopLoss)}</span>
                <span>Target {formatMoney(nextCandidate.targetPrice)}</span>
                <strong>
                  Risk {formatMoney(candidateAssessment.plan.riskDollars)} ·
                  Reward {formatMoney(candidateAssessment.plan.rewardDollars)} ·
                  {candidateAssessment.plan.rewardRisk.toFixed(2)}R
                </strong>
              </div>
            )}
            {!nextCandidate && lastDecision && (
              <div className="bot-candidate-metrics">
                <span>Last entry {formatMoney(lastDecision.entryPrice)}</span>
                <span>Stop {formatMoney(lastDecision.stopLoss)}</span>
                <span>Target {formatMoney(lastDecision.targetPrice)}</span>
                {lastDecision.riskDollars !== null &&
                  lastDecision.rewardDollars !== null &&
                  lastDecision.rewardRisk !== null && (
                    <strong>
                      Risk {formatMoney(lastDecision.riskDollars)} ·
                      Reward {formatMoney(lastDecision.rewardDollars)} ·
                      {lastDecision.rewardRisk.toFixed(2)}R
                    </strong>
                  )}
              </div>
            )}
          </article>
        </div>
      </section>

      {dailyResults.paused && (
        <div className="guardrail-notice">
          Today&apos;s limit is reached ({dailyResults.wins} wins ·{" "}
          {dailyResults.losses} losses). Open positions remain monitored, but no
          new paper orders will be opened until tomorrow.
        </div>
      )}
      {openPositionOnOtherMarket && (
        <div className="guardrail-notice">
          The chart is showing {market}. Open bot positions in another market are
          not receiving live quotes or automatic exits; select that market to
          resume monitoring. New entries are paused in the meantime.
        </div>
      )}
      {account.drawdownBreached && (
        <div className="guardrail-notice">
          This account&apos;s drawdown floor was breached. The paper bot is
          stopped and will not reset or replenish the balance. Delete this
          account&apos;s paper history below only if you want to start a fresh
          simulation.
        </div>
      )}

      <div className="account-columns">
        <div>
          <div className="subheading">
            <h4>Open bot positions</h4>
            <span>Current drawdown {currentDrawdown.toFixed(2)}%</span>
          </div>
          {account.positions.length ? (
            <div className="position-list">
              {account.positions.map((position) => {
                const mark = account.markPrices[position.market] ?? position.entry;
                const pnl =
                  (mark - position.entry) *
                  position.quantity *
                  (position.direction === "LONG" ? 1 : -1);
                const riskDollars =
                  Math.abs(position.entry - position.stopLoss) * position.quantity;
                const rewardDollars =
                  Math.abs(position.targetPrice - position.entry) * position.quantity;
                const strategy = PAPER_STRATEGIES.find(
                  (item) => item.id === position.strategy
                );
                return (
                  <article className="position-row" key={position.id}>
                    <strong className={position.direction === "LONG" ? "positive" : "negative"}>
                      {position.market} · {position.direction}
                    </strong>
                    <span>{position.strategy}</span>
                    <small>
                      Entry {formatMoney(position.entry)} · Mark {formatMoney(mark)} ·
                      Qty {position.quantity.toFixed(6)}
                    </small>
                    <small>
                      Stop {formatMoney(position.stopLoss)} · Target{" "}
                      {formatMoney(position.targetPrice)}
                    </small>
                    <small>
                      If stopped: −{formatMoney(riskDollars)} · At target: +
                      {formatMoney(rewardDollars)} ·{" "}
                      {riskDollars > 0 ? (rewardDollars / riskDollars).toFixed(2) : "—"}R
                    </small>
                    <small>
                      Entry rule: {strategy?.entryRule ?? "Rule-based strategy signal."}
                    </small>
                    <strong className={pnl >= 0 ? "positive" : "negative"}>
                      {pnl >= 0 ? "+" : ""}{formatMoney(pnl)}
                    </strong>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="empty-note">No open bot positions. The bot waits for a valid strategy signal.</p>
          )}
        </div>

        <div>
          <div className="subheading">
            <h4>Weekly insight · Monday–Sunday</h4>
            <span>{weekStart.toLocaleDateString()} · local time</span>
          </div>
          <div className="weekly-summary">
            <div><small>BOT P&amp;L THIS WEEK</small><strong className={weeklyBotPnl >= 0 ? "positive" : "negative"}>{weeklyBotPnl >= 0 ? "+" : ""}{formatMoney(weeklyBotPnl)}</strong></div>
            <div><small>YOUR P&amp;L THIS WEEK</small><strong className={weeklyPersonalPnl >= 0 ? "positive" : "negative"}>{weeklyPersonalPnl >= 0 ? "+" : ""}{formatMoney(weeklyPersonalPnl)}</strong></div>
            <div><small>COMBINED THIS WEEK</small><strong className={combinedWeeklyPnl >= 0 ? "positive" : "negative"}>{combinedWeeklyPnl >= 0 ? "+" : ""}{formatMoney(combinedWeeklyPnl)}</strong></div>
            <div><small>TODAY&apos;S WINS / LOSSES</small><strong>{dailyResults.wins} / {dailyResults.losses} · goal 2 / 2</strong></div>
            <div><small>EXISTING JOURNAL · UNIT DELTA</small><strong className={weeklyJournalUnitDelta >= 0 ? "positive" : "negative"}>{weeklyJournalUnitDelta >= 0 ? "+" : ""}{formatMoney(weeklyJournalUnitDelta)}</strong></div>
          </div>
          <div className="strategy-results">
            {weeklyStrategyResults.map((result) => {
              const label = PAPER_STRATEGIES.find((strategy) => strategy.id === result.strategy)?.label ?? result.strategy;
              return (
                <div className="strategy-result" key={result.strategy}>
                  <span>{label}</span>
                  {result.trades ? (
                    <strong className={result.pnl >= 0 ? "positive" : "negative"}>
                      {result.pnl >= 0 ? "+" : ""}{formatMoney(result.pnl)} ·{" "}
                      {result.wins}W/{result.losses}L
                    </strong>
                  ) : (
                    <strong className="no-sample">No closed trades this week</strong>
                  )}
                </div>
              );
            })}
          </div>
          {bestWeeklyStrategy ? (
            <p className="weekly-insight">
              Highest net P&amp;L this week:{" "}
              <strong>
                {PAPER_STRATEGIES.find((item) => item.id === bestWeeklyStrategy.strategy)?.label}
              </strong>{" "}
              ({formatMoney(bestWeeklyStrategy.pnl)} across {bestWeeklyStrategy.trades}{" "}
              closed trades). Lowest:{" "}
              <strong>
                {PAPER_STRATEGIES.find((item) => item.id === weakestWeeklyStrategy?.strategy)?.label}
              </strong>{" "}
              ({formatMoney(weakestWeeklyStrategy?.pnl ?? 0)}). Historical results
              are descriptive, not a market prediction.
            </p>
          ) : (
            <p className="weekly-insight">
              There are no closed bot trades this week to compare yet.
            </p>
          )}
          <p className="analysis-note">
            Strategy analytics compare this bot&apos;s recorded setups; they do not
            train a reliable market-prediction model. Paper fills omit fees,
            slippage, liquidity limits, and market impact.
          </p>
        </div>
      </div>

      <div className="trade-history">
        <div className="subheading">
          <h4>Bot trade history</h4>
          <span>{account.closedTrades.length} closed · newest first</span>
        </div>
        {account.closedTrades.slice(0, 30).map((trade) => {
          const strategy = PAPER_STRATEGIES.find(
            (item) => item.id === trade.strategy
          );
          return (
            <article className="history-row" key={trade.id}>
              <div>
                <strong className={trade.direction === "LONG" ? "positive" : "negative"}>
                  {trade.market} · {trade.direction} · {strategy?.label ?? trade.strategy}
                </strong>
                <small>
                  {new Date(trade.openedAt).toLocaleString()} →{" "}
                  {new Date(trade.closedAt).toLocaleString()} ·{" "}
                  {trade.closeReason.replace("-", " ")}
                </small>
                <small>Rule used: {strategy?.entryRule ?? "Rule-based strategy signal."}</small>
              </div>
              <small>
                {trade.quantity.toFixed(6)} units · {formatMoney(trade.entry)} →{" "}
                {formatMoney(trade.exit)}
              </small>
              <small>
                Planned risk {formatMoney(Math.abs(trade.entry - trade.stopLoss) * trade.quantity)} ·
                planned reward {formatMoney(Math.abs(trade.targetPrice - trade.entry) * trade.quantity)}
              </small>
              <strong className={trade.pnl >= 0 ? "positive" : "negative"}>
                {trade.pnl >= 0 ? "+" : ""}{formatMoney(trade.pnl)}
              </strong>
            </article>
          );
        })}
        {account.closedTrades.length === 0 && (
          <p className="empty-note">Closed bot trades and their simulated P&amp;L will appear here.</p>
        )}
      </div>

      <div className="personal-book">
        <div className="subheading">
          <h4>Separate manual trade log</h4>
          <span>{formatMoney(personalAccount.equity)} current equity · {formatMoney(personalAccount.peakEquity)} peak · no leverage</span>
        </div>

        <div className="account-history-controls">
          {confirmDelete ? (
            <>
              <span>
                Permanently delete this selected account&apos;s paper trades,
                balance and drawdown history?
              </span>
              <button type="button" onClick={deleteSelectedAccountHistory}>
                Delete selected history
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)}>
              Delete this account&apos;s paper history
            </button>
          )}
        </div>
        <form className="manual-trade-form" onSubmit={saveManualTrade}>
          <label>
            Market
            <input value={market} readOnly aria-label="Selected market" />
          </label>
          <label>
            Side
            <select
              value={manualDirection}
              onChange={(event) => setManualDirection(event.target.value as PaperDirection)}
            >
              <option value="LONG">Buy / Long</option>
              <option value="SHORT">Sell / Short</option>
            </select>
          </label>
          <label>
            Quantity
            <input type="number" min="0" step="any" value={manualQuantity} onChange={(event) => setManualQuantity(event.target.value)} required />
          </label>
          <label>
            Entry price
            <input type="number" min="0" step="any" value={manualEntry} onChange={(event) => setManualEntry(event.target.value)} required />
          </label>
          <label>
            Exit price
            <input type="number" min="0" step="any" value={manualExit} onChange={(event) => setManualExit(event.target.value)} required />
          </label>
          <label>
            Fees ($)
            <input type="number" min="0" step="any" value={manualFees} onChange={(event) => setManualFees(event.target.value)} />
          </label>
          <label className="notes-field">
            Notes
            <input value={manualNotes} onChange={(event) => setManualNotes(event.target.value)} placeholder="Optional trade note" />
          </label>
          <button type="submit" className="primary-action">Record my trade</button>
        </form>
        {manualTradeError && <p className="manual-trade-error" role="alert">{manualTradeError}</p>}

        <div className="manual-book-list">
          {manualTrades.map((trade) => (
            <article className="manual-book-row" key={trade.id}>
              <div>
                <strong>{trade.market} · {trade.direction === "LONG" ? "BUY" : "SELL"}</strong>
                <small>
                  {trade.quantity} units · {formatMoney(trade.entry)} →{" "}
                  {formatMoney(trade.exit)} · fees {formatMoney(trade.fees)}
                </small>
                {trade.notes && <small>{trade.notes}</small>}
              </div>
              <strong className={trade.pnl >= 0 ? "positive" : "negative"}>
                {trade.pnl >= 0 ? "+" : ""}{formatMoney(trade.pnl)}
              </strong>
              <button
                type="button"
                className="remove-trade"
                onClick={() =>
                  setManualTrades((current) =>
                    current.filter((item) => item.id !== trade.id)
                  )
                }
              >
                Remove
              </button>
            </article>
          ))}
          {manualTrades.length === 0 && (
            <p className="empty-note">No personal trades recorded yet.</p>
          )}
          {journalTrades.map((trade) => (
            <article className="manual-book-row" key={`journal-${trade.id}`}>
              <div>
                <strong>{trade.symbol} · {trade.side === "LONG" ? "BUY / LONG" : "SELL / SHORT"} · Existing journal</strong>
                <small>
                  {formatMoney(trade.entry)} → {formatMoney(trade.exit)} ·
                  price change per unit (not quantity-adjusted)
                </small>
                {trade.notes && <small>{trade.notes}</small>}
              </div>
              <strong className={trade.pnl >= 0 ? "positive" : "negative"}>
                {trade.pnl >= 0 ? "+" : ""}{formatMoney(trade.pnl)}
              </strong>
              <span className="journal-trade-tag">Journal</span>
            </article>
          ))}
        </div>
      </div>

      <div className="cycle-history">
        <div className="subheading">
          <h4>Drawdown events</h4>
          <span>Breaches are recorded; balances are never replenished</span>
        </div>
        {account.cycles.map((cycle) => (
          <div className="cycle-row" key={cycle.id}>
            <span>Cycle {cycle.id.split("-")[0]} · {new Date(cycle.endedAt).toLocaleString()}</span>
            <span>{cycle.closedTradeCount} trades · peak {formatMoney(cycle.peakEquity)}</span>
            <strong className={cycle.netPnl >= 0 ? "positive" : "negative"}>
              {cycle.netPnl >= 0 ? "+" : ""}{formatMoney(cycle.netPnl)} · equity{" "}
              {formatMoney(cycle.endingEquity)}
            </strong>
          </div>
        ))}
        {account.cycles.length === 0 && (
          <p className="empty-note">No drawdown breach has occurred.</p>
        )}
      </div>

      <style jsx>{`
        .paper-desk { margin-top:15px; padding:21px; scroll-margin-top:20px; }
        .desk-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; flex-wrap:wrap; }
        .desk-heading h3 { margin:5px 0 7px; color:#edf3ff; font-size:21px; }
        .desk-heading p { max-width:760px; margin:0; color:#91a4bd; font-size:11px; line-height:1.6; }
        .bot-status { display:flex; align-items:center; gap:7px; border:1px solid #35445a; border-radius:999px; padding:8px 11px; color:#b9c6d6; font-size:10px; }
        .bot-status.running { border-color:#286953; color:#7de0bb; }
        .bot-status.paused { border-color:#76513b; color:#e4b088; }
        .bot-status-dot { width:7px; height:7px; background:#8292a8; border-radius:50%; }
        .running .bot-status-dot { background:#35c99a; }
        .account-metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; margin:17px 0; }
        .account-metrics > div,.weekly-summary > div { min-width:0; padding:11px; border:1px solid #26394d; border-radius:8px; background:#101c2b; }
        .account-metrics small,.weekly-summary small { display:block; margin-bottom:7px; color:#7e91ad; font-size:8px; letter-spacing:.6px; }
        .account-metrics strong,.weekly-summary strong { color:#e6edf7; font-size:13px; overflow-wrap:anywhere; }
        .positive { color:#35c99a !important; }
        .negative { color:#ef6b78 !important; }
        .equity-chart-panel { margin:13px 0 16px; padding:12px; border:1px solid #26394d; border-radius:8px; background:#0d1724; }
        .equity-chart { display:block; width:100%; height:170px; overflow:visible; }
        .equity-grid { fill:none; stroke:#1e2e41; stroke-width:1; }
        .equity-line { fill:none; stroke-width:2.5; stroke-linejoin:round; stroke-linecap:round; }
        .equity-line.rising { stroke:#35c99a; }
        .equity-line.falling { stroke:#ef6b78; }
        .equity-chart-legend { display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; color:#8295ad; font-size:9px; }
        .bot-controls { display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin:12px 0; color:#aab9cc; font-size:10px; }
        .auto-toggle { display:flex; align-items:center; gap:6px; }
        .auto-toggle { color:#edf3ff; font-weight:700; }
        .auto-toggle input { accent-color:#35c99a; }
        .control-help { color:#8295ad; }
        .bot-view { margin:12px 0; padding:11px; border:1px solid #2a4057; border-radius:8px; background:#0d1724; }
        .bot-view-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
        .bot-view-grid article { min-width:0; padding:9px; border:1px solid #26394d; border-radius:6px; background:#101c2b; }
        .bot-view-grid article > small { color:#78e5d8; font-size:8px; letter-spacing:.6px; }
        .bot-view-grid p { margin:6px 0 0; color:#b9c6d6; font-size:10px; line-height:1.55; }
        .bot-candidate-metrics { display:flex; flex-wrap:wrap; gap:5px 10px; margin-top:8px; color:#91a4bd; font-size:9px; }
        .bot-candidate-metrics strong { flex-basis:100%; color:#78e5d8; font-size:9px; }
        .guardrail-notice { margin:10px 0; padding:10px 12px; border:1px solid #74543b; border-radius:7px; background:#231c17; color:#e5bc93; font-size:10px; line-height:1.5; }
        .account-columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:22px; margin-top:17px; }
        .subheading { display:flex; align-items:center; justify-content:space-between; gap:10px; margin:0 0 10px; }
        .subheading h4 { margin:0; color:#e6edf7; font-size:13px; }
        .subheading > span { color:#7e91ad; font-size:9px; text-align:right; }
        .position-list,.strategy-results,.manual-book-list,.cycle-history { display:grid; gap:7px; }
        .position-row { display:grid; grid-template-columns:1fr auto; gap:5px 10px; padding:10px; border:1px solid #26394d; border-radius:7px; background:#0d1724; font-size:10px; }
        .position-row > span { color:#91a4bd; text-align:right; }
        .position-row > small { grid-column:1/-1; color:#8194ad; font-size:9px; }
        .position-row > strong:last-child { justify-self:end; }
        .empty-note,.analysis-note { color:#8295ad; font-size:10px; line-height:1.6; }
        .weekly-summary { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px; }
        .weekly-summary strong { font-size:11px; }
        .strategy-results { margin-top:9px; }
        .strategy-result { display:flex; justify-content:space-between; align-items:center; gap:10px; border-bottom:1px solid #1e2e41; padding:7px 2px; color:#aab9cc; font-size:10px; }
        .strategy-result strong { text-align:right; font-size:9px; }
        .weekly-insight { margin:10px 0 0; color:#aab9cc; font-size:10px; line-height:1.6; }
        .weekly-insight strong { color:#e6edf7; }
        .no-sample { color:#71849e !important; }
        .analysis-note { margin:9px 0 0; }
        .personal-book,.cycle-history { margin-top:21px; padding-top:16px; border-top:1px solid #1e2e41; }
        .trade-history { margin-top:21px; padding-top:16px; border-top:1px solid #1e2e41; }
        .history-row { display:grid; grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) auto; align-items:center; gap:10px; padding:9px 10px; border:1px solid #26394d; border-radius:7px; background:#0d1724; font-size:9px; }
        .history-row > div { display:grid; gap:4px; min-width:0; }
        .history-row small { color:#8295ad; overflow-wrap:anywhere; }
        .history-row > strong { text-align:right; }
        .manual-trade-form { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:9px; align-items:end; margin:12px 0 15px; }
        .manual-trade-form label { display:grid; gap:5px; color:#91a4bd; font-size:9px; }
        .manual-trade-form input,.manual-trade-form select { min-width:0; width:100%; padding:8px; border:1px solid #2a4057; border-radius:6px; background:#09121f; color:#edf3ff; font-size:10px; }
        .manual-trade-form .notes-field { grid-column:span 2; }
        .manual-trade-form button { min-height:34px; padding:8px 11px; border:1px solid #327c78; border-radius:6px; background:#17413f; color:#a6f1e1; font-size:10px; }
        .manual-trade-error { margin:0 0 10px; color:#ffb7bd; font-size:10px; }
        .manual-book-row,.cycle-row { display:grid; grid-template-columns:minmax(0,1fr) auto auto; align-items:center; gap:12px; padding:9px 10px; border:1px solid #26394d; border-radius:7px; background:#0d1724; font-size:10px; }
        .manual-book-row > div { display:grid; gap:4px; min-width:0; }
        .manual-book-row small { color:#8295ad; overflow-wrap:anywhere; }
        .remove-trade { border:0; background:transparent; color:#ef8790; font-size:9px; }
        .journal-trade-tag { color:#71849e; font-size:9px; text-align:right; }
        .cycle-row { grid-template-columns:repeat(3,minmax(0,1fr)); color:#aab9cc; font-size:9px; }
        .cycle-row strong { text-align:right; }
        .account-history-controls { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin-top:12px; color:#cfad77; font-size:10px; }
        .account-history-controls button { border:1px solid #76513b; border-radius:7px; background:#271d19; color:#efba93; padding:8px 10px; font-size:10px; }
        @media(max-width:900px) { .account-metrics { grid-template-columns:repeat(3,minmax(0,1fr)); } .account-columns { grid-template-columns:1fr; } }
        @media(max-width:580px) { .account-metrics { grid-template-columns:repeat(2,minmax(0,1fr)); } .bot-view-grid { grid-template-columns:1fr; } .manual-trade-form { grid-template-columns:repeat(2,minmax(0,1fr)); } .manual-book-row,.history-row { grid-template-columns:minmax(0,1fr) auto; } .manual-book-row .remove-trade { grid-column:2; justify-self:end; } .history-row > small { grid-column:1/-1; } .history-row > strong { grid-column:2; grid-row:1; } .cycle-row { grid-template-columns:1fr; } .cycle-row strong { text-align:left; } }
      `}</style>
    </section>
  );
}
