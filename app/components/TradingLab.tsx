"use client";

import { useEffect, useState } from "react";
import type { MarketSnapshot } from "./MarketChart";
import AlpacaPaperPanel from "./AlpacaPaperPanel";

type Setup = {
  direction: "LONG" | "SHORT";
  stage: string;
  explanation: string;
  sweepTime?: number;
  bosTime?: number | null;
  retestTime?: number | null;
  stopLoss?: number | null;
  target1?: number | null;
  target2?: number | null;
};

export type StrategyId = "ema-pullback" | "liquidity-retest" | "rsi-reversal";

type PaperTrade = {
  id: string;
  market: string;
  direction: "LONG" | "SHORT";
  entry: number;
  exit?: number;
  openedAt: string;
  closedAt?: string;
  setupStage: string;
  review?: "followed" | "changed";
};

type Props = {
  market: string;
  timeframeLabel: string;
  snapshot: MarketSnapshot | null;
  setups: Setup[];
  scannerAvailable: boolean;
  scannerStale: boolean;
  activeStrategies: StrategyId[];
  onStrategyToggle: (strategy: StrategyId) => void;
};

const STRATEGIES: Array<{
  id: StrategyId;
  name: string;
  shortName: string;
  summary: string;
  steps: string[];
}> = [
  {
    id: "ema-pullback",
    name: "EMA trend pullback",
    shortName: "EMA PULLBACK",
    summary: "Use EMA alignment as a trend filter; wait for price to pull back before evaluating a setup.",
    steps: [
      "Check whether price and EMA 20 / EMA 50 point in the same direction.",
      "Wait for a pullback toward the fast EMA; don't chase an extended candle.",
      "Look for a clear reaction and define invalidation before a paper entry.",
    ],
  },
  {
    id: "liquidity-retest",
    name: "Liquidity sweep + retest",
    shortName: "SWEEP + RETEST",
    summary: "Study the scanner's existing sweep, structure-break and retest observations.",
    steps: [
      "Mark the nearby swing level where stops may cluster.",
      "Wait for a sweep and a close back through the level; a wick alone is not confirmation.",
      "Look for a structure break and retest; skip it if the idea is invalidated.",
    ],
  },
  {
    id: "rsi-reversal",
    name: "RSI extreme watch",
    shortName: "RSI WATCH",
    summary: "Use RSI 14 only as a context clue; an extreme reading by itself is not a reversal signal.",
    steps: [
      "Notice RSI below 30 or above 70 as an observation, not an entry.",
      "Wait for price action to confirm a possible change in direction.",
      "Set an invalidation point and paper-test the plan before judging it.",
    ],
  },
];

const SCENARIOS = [
  {
    prompt: "Price is above EMA 20 and EMA 50, RSI is 54, but price has not pulled back or confirmed a trigger. What is the disciplined next step?",
    answer: "WAIT",
    explanation: "The trend context alone is not an entry. Waiting for the pullback and a defined invalidation avoids chasing.",
  },
  {
    prompt: "Price sweeps a recent support, closes back above it, then retests the reclaimed level. A planned invalidation is clear. Which paper idea best matches this setup?",
    answer: "LONG",
    explanation: "That sequence matches a possible bullish sweep-and-retest exercise. It can still fail, so keep the invalidation and paper-only risk limits.",
  },
  {
    prompt: "Price spikes toward a prior high, but there is no close confirmation or retest. Should you copy a direction immediately?",
    answer: "WAIT",
    explanation: "A fast move without confirmation can reverse. Waiting is a valid decision; no setup is better than inventing one.",
  },
];

const formatPrice = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value)
    ? "Not available"
    : value.toLocaleString("en-US", { maximumFractionDigits: 6 });

function isPaperTrade(value: unknown): value is PaperTrade {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const trade = value as Record<string, unknown>;

  return (
    typeof trade.id === "string" &&
    typeof trade.market === "string" &&
    (trade.direction === "LONG" || trade.direction === "SHORT") &&
    typeof trade.entry === "number" &&
    Number.isFinite(trade.entry) &&
    typeof trade.openedAt === "string" &&
    typeof trade.setupStage === "string" &&
    (trade.exit === undefined ||
      (typeof trade.exit === "number" && Number.isFinite(trade.exit))) &&
    (trade.closedAt === undefined || typeof trade.closedAt === "string") &&
    (trade.review === undefined ||
      trade.review === "followed" ||
      trade.review === "changed")
  );
}

function StrategyDiagram({ strategy }: { strategy: StrategyId }) {
  const label =
    strategy === "ema-pullback"
      ? "Price pulling back toward rising moving averages"
      : strategy === "liquidity-retest"
      ? "Price sweeps a level, reclaims it, then retests"
      : "RSI observation with a separate price confirmation";

  return (
    <svg
      className="lab-diagram"
      viewBox="0 0 300 92"
      role="img"
      aria-label={label}
    >
      <path d="M12 72H288M12 44H288M12 16H288" className="diagram-grid" />
      {strategy === "ema-pullback" && (
        <>
          <path d="M16 68C62 66 76 48 109 43S153 26 181 28 233 20 284 15" className="diagram-line teal" />
          <path d="M16 77C55 72 76 65 108 57S160 46 191 42 242 35 284 31" className="diagram-line gold" />
          <path d="M17 79L48 60 74 52 102 37 128 43 152 58 176 39 205 35 237 25 282 18" className="diagram-price" />
          <circle cx="152" cy="58" r="4" className="diagram-dot" />
        </>
      )}
      {strategy === "liquidity-retest" && (
        <>
          <path d="M14 45H286" className="diagram-line gold dashed" />
          <path d="M18 61L54 54 88 47 120 49 146 76 166 38 193 31 220 43 245 37 282 26" className="diagram-price" />
          <circle cx="146" cy="76" r="4" className="diagram-dot" />
          <circle cx="220" cy="43" r="4" className="diagram-dot" />
        </>
      )}
      {strategy === "rsi-reversal" && (
        <>
          <path d="M14 27H286M14 66H286" className="diagram-line gold dashed" />
          <path d="M18 42C42 37 52 24 73 31S105 74 129 68 159 48 181 53 212 76 233 62 263 49 282 38" className="diagram-price" />
          <circle cx="105" cy="67" r="4" className="diagram-dot" />
        </>
      )}
    </svg>
  );
}

export default function TradingLab({
  market,
  timeframeLabel,
  snapshot,
  setups,
  scannerAvailable,
  scannerStale,
  activeStrategies,
  onStrategyToggle,
}: Props) {
  const [paperTrades, setPaperTrades] = useState<PaperTrade[]>([]);
  const [storageReady, setStorageReady] = useState(false);
  const [exitDrafts, setExitDrafts] = useState<Record<string, string>>({});
  const [scenarioIndex, setScenarioIndex] = useState(0);
  const [scenarioAnswer, setScenarioAnswer] = useState<string | null>(null);
  const [scenarioScore, setScenarioScore] = useState(0);
  const [answeredScenarios, setAnsweredScenarios] = useState(0);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ma-paper-trades");
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.every(isPaperTrade)) {
          setPaperTrades(parsed);
        }
      }
    } catch (error) {
      console.error("Could not restore paper-trading records:", error);
    } finally {
      setStorageReady(true);
    }
  }, []);

  useEffect(() => {
    if (!storageReady) return;

    try {
      localStorage.setItem("ma-paper-trades", JSON.stringify(paperTrades));
    } catch (error) {
      console.error("Could not save paper-trading records:", error);
    }
  }, [paperTrades, storageReady]);

  const liveSetupCount = setups.filter(
    (setup) =>
      setup.stage !== "INVALIDATED" &&
      setup.stage !== "TARGET REACHED · REASSESS"
  ).length;

  function copyToPaper(setup: Setup) {
    if (!snapshot || scannerStale || !scannerAvailable) return;

    setPaperTrades((trades) => [
      {
        id: `${Date.now()}-${trades.length}`,
        market,
        direction: setup.direction,
        entry: snapshot.price,
        openedAt: new Date().toISOString(),
        setupStage: setup.stage,
      },
      ...trades,
    ]);
  }

  function closePaperTrade(trade: PaperTrade) {
    const exit = Number(exitDrafts[trade.id]);
    if (!Number.isFinite(exit) || exit <= 0) return;

    setPaperTrades((trades) =>
      trades.map((item) =>
        item.id === trade.id
          ? {
              ...item,
              exit,
              closedAt: new Date().toISOString(),
              review: item.review || "changed",
            }
          : item
      )
    );
  }

  function answerScenario(answer: string) {
    if (scenarioAnswer !== null) return;
    setScenarioAnswer(answer);
    setAnsweredScenarios((count) => count + 1);
    if (answer === SCENARIOS[scenarioIndex].answer) {
      setScenarioScore((score) => score + 1);
    }
  }

  function nextScenario() {
    setScenarioIndex((index) => (index + 1) % SCENARIOS.length);
    setScenarioAnswer(null);
  }

  return (
    <section id="trading-lab" className="trading-lab">
      <section id="trading-strategies" className="panel lab-panel">
        <div className="lab-heading">
          <div>
            <div className="eyebrow">CHART LENSES · EDUCATIONAL RULE SETS</div>
            <h3>Strategy library</h3>
            <p className="muted">
              Turn on a lens to focus chart overlays and review its checklist.
              These display controls are separate from the automated paper
              strategies configured in Paper Account &amp; Performance.
            </p>
          </div>
          <span className="feed-pill">{activeStrategies.length} active</span>
        </div>

        <div className="strategy-grid">
          {STRATEGIES.map((strategy) => {
            const active = activeStrategies.includes(strategy.id);
            let monitor = "Waiting for chart data";

            if (strategy.id === "ema-pullback" && snapshot) {
              if (snapshot.ema20 == null || snapshot.ema50 == null) {
                monitor = "EMA data unavailable";
              } else if (snapshot.price > snapshot.ema20 && snapshot.ema20 > snapshot.ema50) {
                monitor = "Bullish EMA alignment · pullback still needs confirmation";
              } else if (snapshot.price < snapshot.ema20 && snapshot.ema20 < snapshot.ema50) {
                monitor = "Bearish EMA alignment · pullback still needs confirmation";
              } else {
                monitor = "Mixed EMA alignment · no directional alignment";
              }
            } else if (strategy.id === "liquidity-retest") {
              if (!scannerAvailable || scannerStale) {
                monitor = "Scanner unavailable or stale";
              } else {
                monitor = liveSetupCount
                  ? `${liveSetupCount} scanner candidate${liveSetupCount === 1 ? "" : "s"} · verify stage`
                  : "No qualifying scanner setup right now";
              }
            } else if (strategy.id === "rsi-reversal" && snapshot) {
              if (snapshot.rsi == null) {
                monitor = "RSI data unavailable";
              } else if (snapshot.rsi < 30) {
                monitor = "RSI below 30 · wait for price confirmation";
              } else if (snapshot.rsi > 70) {
                monitor = "RSI above 70 · wait for price confirmation";
              } else {
                monitor = "RSI is between the watch thresholds";
              }
            }

            return (
              <article className={`strategy-card ${active ? "is-active" : ""}`} key={strategy.id}>
                <div className="strategy-card-head">
                  <div>
                    <span className="strategy-code">{strategy.shortName}</span>
                    <h4>{strategy.name}</h4>
                  </div>
                  <button
                    type="button"
                    className={`strategy-toggle ${active ? "selected" : ""}`}
                    aria-pressed={active}
                    onClick={() => onStrategyToggle(strategy.id)}
                  >
                    {active ? "On chart" : "Add to chart"}
                  </button>
                </div>
                <StrategyDiagram strategy={strategy.id} />
                <p>{strategy.summary}</p>
                <ol>
                  {strategy.steps.map((step) => <li key={step}>{step}</li>)}
                </ol>
                <div className="strategy-monitor">
                  <span>{active ? "CHART MONITOR" : "AVAILABLE CONTEXT"}</span>
                  <strong>{monitor}</strong>
                </div>
              </article>
            );
          })}
        </div>
        <p className="lab-disclaimer">
          EMA and RSI lenses use values already calculated for the chart.
          Liquidity observations come only from the existing scanner. They do
          not predict future prices; paper results are historical simulations,
          not live orders or guaranteed signals.
        </p>
      </section>

      <AlpacaPaperPanel />

      <section id="paper-copy" className="panel lab-panel">
        <div className="lab-heading">
          <div>
            <div className="eyebrow">SIMULATION ONLY · NO EXCHANGE ORDERS</div>
            <h3>Local practice scalping desk</h3>
            <p className="muted">
              This separate browser-only exercise copies a current scanner
              candidate at the displayed chart quote. Use the Alpaca
              panel above for account-backed paper orders.
            </p>
          </div>
          <span className="feed-pill">
            {market} · {timeframeLabel}
          </span>
        </div>

        <div className="paper-quote-row">
          <div>
            <small>CHART QUOTE · {snapshot?.feed || "waiting for feed"}</small>
            <strong>{snapshot ? formatPrice(snapshot.price) : "Unavailable"}</strong>
          </div>
          <div>
            <small>ACTIVE SCANNER CANDIDATES</small>
            <strong>{scannerStale || !scannerAvailable ? "Paused" : liveSetupCount}</strong>
          </div>
        </div>

        {scannerStale && (
          <div className="lab-warning">
            Paper-copy is paused because scanner data is marked stale.
          </div>
        )}
        {!scannerAvailable && !scannerStale && (
          <div className="lab-warning">
            Paper-copy is paused until a current scanner result is available.
          </div>
        )}

        <div className="paper-setups">
          {setups
            .filter(
              (setup) =>
                setup.stage !== "INVALIDATED" &&
                setup.stage !== "TARGET REACHED · REASSESS"
            )
            .map((setup) => (
              <article className="paper-setup" key={`${setup.direction}-${setup.stage}`}>
                <div>
                  <strong className={setup.direction === "LONG" ? "positive" : "negative"}>
                    {setup.direction} · {setup.stage}
                  </strong>
                  <p>{setup.explanation}</p>
                </div>
                <button
                  type="button"
                  className="primary-action"
                  onClick={() => copyToPaper(setup)}
                  disabled={!snapshot || scannerStale || !scannerAvailable}
                >
                  Paper-copy
                </button>
              </article>
            ))}
          {liveSetupCount === 0 && (
            <div className="empty-state">
              {scannerAvailable && !scannerStale
                ? "No current scanner candidate to paper-copy. Waiting is part of the exercise."
                : "No fresh scanner candidate is available."}
            </div>
          )}
        </div>

        <div className="paper-trade-list">
          <h4>Practice trades · saved in this browser</h4>
          {paperTrades.map((trade) => {
            const closed = trade.exit !== undefined;
            const pnl = closed
              ? trade.direction === "LONG"
                ? trade.exit! - trade.entry
                : trade.entry - trade.exit!
              : null;

            return (
              <article className="paper-trade" key={trade.id}>
                <div className="paper-trade-details">
                  <strong>{trade.market} · {trade.direction}</strong>
                  <small>
                    Paper entry {formatPrice(trade.entry)} · {trade.setupStage} ·{" "}
                    {new Date(trade.openedAt).toLocaleString()}
                  </small>
                  {closed ? (
                    <>
                      <small>Paper exit {formatPrice(trade.exit)}</small>
                      <strong className={pnl! >= 0 ? "positive" : "negative"}>
                        Price change / unit: {pnl! >= 0 ? "+" : ""}{formatPrice(pnl)}
                      </strong>
                      <p className="trade-feedback">
                        {trade.review === "followed"
                          ? "Process note: following the plan is useful discipline, regardless of this outcome. Keep recording invalidation and execution assumptions."
                          : "Review note: write down why you changed the plan and whether the scanner evidence still held. A different outcome alone doesn't prove the decision was good or bad."}
                        {" "}This simulation excludes fees, slippage, position size, and realistic fills.
                      </p>
                    </>
                  ) : (
                    <div className="paper-close-form">
                      <label>
                        Simulated exit quote
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={exitDrafts[trade.id] || ""}
                          onChange={(event) =>
                            setExitDrafts((drafts) => ({
                              ...drafts,
                              [trade.id]: event.target.value,
                            }))
                          }
                          placeholder="Enter an exit price"
                        />
                      </label>
                      <label>
                        Did you follow your plan?
                        <select
                          value={trade.review || ""}
                          onChange={(event) => {
                            const value = event.target.value;
                            setPaperTrades((trades) =>
                              trades.map((item) =>
                                item.id === trade.id
                                  ? {
                                      ...item,
                                      review:
                                        value === "followed" || value === "changed"
                                          ? value
                                          : undefined,
                                    }
                                  : item
                              )
                            );
                          }}
                        >
                          <option value="">Choose one</option>
                          <option value="followed">Yes, I followed it</option>
                          <option value="changed">No, I changed it</option>
                        </select>
                      </label>
                      <button
                        type="button"
                        className="primary-action"
                        disabled={!exitDrafts[trade.id] || !trade.review}
                        onClick={() => closePaperTrade(trade)}
                      >
                        Review paper trade
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
          {paperTrades.length === 0 && (
            <div className="empty-state">No practice trades yet.</div>
          )}
        </div>
        <p className="lab-disclaimer">
          These practice records are browser-only and never reach Alpaca. The
          automated worker is controlled separately in the Alpaca panel above.
        </p>
      </section>

      <section id="paper-game" className="panel lab-panel">
        <div className="lab-heading">
          <div>
            <div className="eyebrow">PRACTICE MODE · DECISION FEEDBACK</div>
            <h3>Paper-trading practice game</h3>
            <p className="muted">
              Read the setup and choose LONG, SHORT, or WAIT. The exercise
              rewards waiting for evidence; it does not forecast a live market.
            </p>
          </div>
          <span className="feed-pill">
            Score {scenarioScore}/{answeredScenarios}
          </span>
        </div>

        <div className="scenario-card">
          <div className="scenario-topline">
            <span>SCENARIO {(scenarioIndex + 1).toString().padStart(2, "0")}</span>
            <span>SIMULATED EXERCISE</span>
          </div>
          <p>{SCENARIOS[scenarioIndex].prompt}</p>
          <div className="scenario-choices">
            {(["LONG", "SHORT", "WAIT"] as const).map((answer) => (
              <button
                type="button"
                key={answer}
                className={scenarioAnswer === answer ? "selected" : ""}
                disabled={scenarioAnswer !== null}
                onClick={() => answerScenario(answer)}
              >
                {answer}
              </button>
            ))}
          </div>
          {scenarioAnswer && (
            <div className={`scenario-feedback ${scenarioAnswer === SCENARIOS[scenarioIndex].answer ? "correct" : "incorrect"}`}>
              <strong>
                {scenarioAnswer === SCENARIOS[scenarioIndex].answer
                  ? "Good process read"
                  : `Better answer: ${SCENARIOS[scenarioIndex].answer}`}
              </strong>
              <p>{SCENARIOS[scenarioIndex].explanation}</p>
            </div>
          )}
          <button type="button" className="next-scenario" onClick={nextScenario} disabled={!scenarioAnswer}>
            Next scenario →
          </button>
        </div>
        <p className="lab-disclaimer">
          This is a fixed educational quiz, not historical replay or a forecast.
          Practice outcomes do not indicate future performance.
        </p>
      </section>

      <style jsx>{`
        .trading-lab { display:grid; gap:15px; margin-top:15px; scroll-margin-top:20px; }
        .lab-panel { padding:21px; min-width:0; scroll-margin-top:20px; }
        .lab-heading { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; }
        .lab-heading h3 { margin:8px 0; font-size:19px; }
        .lab-heading .muted { max-width:760px; }
        .strategy-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:11px; margin-top:18px; }
        .strategy-card { min-width:0; padding:14px; border:1px solid #26394d; border-radius:11px; background:#0b1522; }
        .strategy-card.is-active { border-color:#327c78; box-shadow:inset 0 0 0 1px #327c7840; }
        .strategy-card-head { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
        .strategy-card h4 { margin:6px 0 0; font-size:14px; }
        .strategy-code,.scenario-topline { color:#7e91ad; font-size:9px; font-weight:800; letter-spacing:1.2px; }
        .strategy-toggle,.scenario-choices button,.next-scenario { border:1px solid #2b4359; border-radius:7px; padding:8px 10px; background:#122133; color:#b8c8db; font-size:10px; }
        .strategy-toggle.selected,.scenario-choices button.selected { color:#7ee5d2; background:#153a38; border-color:#327c78; }
        .lab-diagram { display:block; width:100%; height:92px; margin:13px 0 9px; border:1px solid #1e3044; border-radius:8px; background:#09121e; }
        .diagram-grid { stroke:#1d2c3d; stroke-width:1; }
        .diagram-line { fill:none; stroke-width:2; }
        .diagram-line.teal { stroke:#35c99a; }
        .diagram-line.gold { stroke:#e6b85c; }
        .diagram-line.dashed { stroke-dasharray:5 5; }
        .diagram-price { fill:none; stroke:#d4deeb; stroke-width:2.5; stroke-linecap:round; stroke-linejoin:round; }
        .diagram-dot { fill:#e6b85c; stroke:#fff0c1; stroke-width:1.5; }
        .strategy-card > p,.strategy-card li,.paper-setup p { color:#9aadc4; font-size:11px; line-height:1.55; }
        .strategy-card > p { min-height:50px; margin:0 0 9px; }
        .strategy-card ol { margin:0; padding-left:19px; }
        .strategy-card li { padding:3px 0; }
        .strategy-monitor { display:grid; gap:5px; padding:10px; margin-top:12px; background:#111e2d; border-radius:7px; }
        .strategy-monitor span,.paper-quote-row small { color:#7e91ad; font-size:8px; font-weight:800; letter-spacing:1px; }
        .strategy-monitor strong { color:#c6d8e9; font-size:10px; line-height:1.45; }
        .lab-disclaimer { margin:13px 0 0; color:#72869f; font-size:10px; line-height:1.55; }
        .paper-quote-row { display:flex; gap:10px; margin:16px 0; }
        .paper-quote-row > div { flex:1; min-width:0; padding:12px; background:#0b1522; border:1px solid #24374c; border-radius:8px; }
        .paper-quote-row strong { display:block; margin-top:7px; color:#edf3ff; font-size:16px; overflow-wrap:anywhere; }
        .lab-warning { padding:10px 12px; margin:10px 0; border:1px solid #70582e; border-radius:8px; background:#342b1c55; color:#e4c78c; font-size:11px; line-height:1.5; }
        .paper-setups { display:grid; gap:8px; }
        .paper-setup,.paper-trade { display:flex; justify-content:space-between; align-items:center; gap:14px; padding:12px; border:1px solid #24374c; background:#0b1522; border-radius:9px; }
        .paper-setup strong,.paper-trade-details > strong { font-size:11px; }
        .paper-setup p { margin:6px 0 0; }
        .primary-action { white-space:nowrap; }
        .primary-action:disabled { opacity:.45; cursor:not-allowed; }
        .paper-trade-list { display:grid; gap:8px; margin-top:19px; }
        .paper-trade-list h4 { margin:0 0 3px; font-size:13px; }
        .paper-trade { align-items:flex-start; }
        .paper-trade-details { width:100%; min-width:0; display:grid; gap:7px; }
        .paper-trade-details small { color:#8da1ba; font-size:10px; line-height:1.45; }
        .trade-feedback { margin:0; padding:9px; border-left:2px solid #4f8391; background:#111e2d; color:#aebfd2; font-size:10px; line-height:1.5; }
        .paper-close-form { display:flex; align-items:flex-end; flex-wrap:wrap; gap:9px; margin-top:6px; }
        .paper-close-form label { display:grid; gap:5px; color:#8da1ba; font-size:9px; }
        .paper-close-form input,.paper-close-form select { min-width:150px; padding:9px; border:1px solid #2a4057; border-radius:7px; background:#09121f; color:#edf3ff; }
        .scenario-card { margin-top:16px; padding:17px; border:1px solid #26394d; border-radius:10px; background:#0b1522; }
        .scenario-topline { display:flex; justify-content:space-between; gap:8px; }
        .scenario-card > p { max-width:800px; color:#d5dfec; font-size:14px; line-height:1.6; }
        .scenario-choices { display:flex; gap:8px; flex-wrap:wrap; }
        .scenario-choices button { min-width:88px; }
        .scenario-choices button:disabled { cursor:default; opacity:.8; }
        .scenario-feedback { margin-top:13px; padding:11px; border-radius:8px; background:#111e2d; border:1px solid #34495e; }
        .scenario-feedback.correct { border-color:#327c78; }
        .scenario-feedback.incorrect { border-color:#70582e; }
        .scenario-feedback strong { font-size:11px; color:#c9e6df; }
        .scenario-feedback p { color:#aabbd0; font-size:11px; line-height:1.5; margin:6px 0 0; }
        .next-scenario { margin-top:12px; }
        .next-scenario:disabled { opacity:.45; cursor:not-allowed; }
        @media(max-width:900px) { .strategy-grid { grid-template-columns:1fr 1fr; } }
        @media(max-width:600px) {
          .lab-panel { padding:15px; }
          .lab-heading { flex-direction:column; }
          .strategy-grid { grid-template-columns:1fr; }
          .strategy-card > p { min-height:0; }
          .paper-quote-row { flex-direction:column; }
          .paper-setup { align-items:flex-start; flex-direction:column; }
          .paper-close-form { align-items:stretch; flex-direction:column; }
          .paper-close-form input,.paper-close-form select { width:100%; }
        }
      `}</style>
    </section>
  );
}
