"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_FUNDED_ACCOUNT_PLAN,
  getFundedAccountKey,
  getFundedAccountProgress,
  getMaxDrawdownAmount,
  INSTANT_FUNDED_ACCOUNTS,
  PAPER_REWARD_RISK_OPTIONS,
  type FundedAccountPlan,
} from "../lib/funded-accounts";
import { PAPER_STRATEGIES, type PaperSignalStrategy } from "../lib/paper-signals";
import {
  PAPER_MIN_PROFIT_TARGET,
  type PaperChartSummary,
} from "../lib/paper-account";

type Props = {
  plan: FundedAccountPlan;
  onPlanChange: (plan: FundedAccountPlan) => void;
  summary: PaperChartSummary | null;
  selectedStrategies: PaperSignalStrategy[];
  onStrategyToggle: (strategy: PaperSignalStrategy) => void;
};

const money = (value: number) =>
  value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });

const EVALUATION_ACCOUNT_SIZES = Array.from(
  { length: 100 },
  (_, index) => (index + 1) * 1_000
);

function StrategyExample({ strategy }: { strategy: PaperSignalStrategy }) {
  if (strategy === "liquidity-retest") {
    return (
      <svg viewBox="0 0 160 72" role="img" aria-label="Example of a liquidity sweep and retest">
        <path d="M8 28H152" className="level" />
        <path d="M14 37L31 30L48 35L65 25L82 47L99 34L116 23L133 30L149 19" className="price" />
        <circle cx="82" cy="47" r="3" className="mark" />
        <path d="M82 55V64H116" className="retest" />
        <text x="8" y="23">liquidity</text>
      </svg>
    );
  }

  if (strategy === "ema-pullback") {
    return (
      <svg viewBox="0 0 160 72" role="img" aria-label="Example of an EMA trend pullback">
        <path d="M8 56C35 52 42 46 62 43S97 36 151 16" className="ema-slow" />
        <path d="M8 49C31 42 42 38 59 33S76 44 89 35S118 22 151 11" className="ema-fast" />
        <path d="M15 47V37M25 42V31M37 39V27M49 32V22M62 43V31M75 48V38M89 36V25M104 29V19M119 23V13M136 17V8" className="wick" />
        <circle cx="89" cy="35" r="3" className="mark" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 160 72" role="img" aria-label="Example of RSI exiting an extreme">
      <path d="M8 20H152M8 52H152" className="level" />
      <text x="10" y="17">70</text>
      <text x="10" y="64">30</text>
      <path d="M8 38C24 39 29 62 45 60S62 43 75 54S92 19 107 29S128 47 151 35" className="price" />
      <circle cx="75" cy="54" r="3" className="mark" />
    </svg>
  );
}

function nextCalendarDays(now: Date, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now);
    date.setDate(now.getDate() + index);
    return date;
  });
}

export default function EvaluationStrategyPanel({
  plan,
  onPlanChange,
  summary,
  selectedStrategies,
  onStrategyToggle,
}: Props) {
  const [today, setToday] = useState<Date | null>(null);
  const accountKey = getFundedAccountKey(plan);
  const matchingSummary = summary?.accountKey === accountKey ? summary : null;
  const equity = matchingSummary?.equity ?? plan.startingBalance;
  const highWatermark = matchingSummary?.highWatermark ?? plan.startingBalance;
  const progress = getFundedAccountProgress(plan, equity, highWatermark);
  const riskAmount = plan.startingBalance * plan.riskPerTradePercent / 100;
  const projectedReward = riskAmount * plan.minimumRewardRisk;
  const remainingTarget = progress.profitRemaining;
  const pacePerSession = remainingTarget === null
    ? null
    : remainingTarget / plan.planningHorizonDays;
  const enabledStrategyLabels = PAPER_STRATEGIES
    .filter((strategy) => selectedStrategies.includes(strategy.id))
    .map((strategy) => strategy.label);

  useEffect(() => {
    setToday(new Date());
  }, []);

  function updatePlan(changes: Partial<FundedAccountPlan>) {
    onPlanChange({ ...plan, ...changes });
  }

  function selectProgram(program: FundedAccountPlan["program"]) {
    if (program === "instant") {
      const firstInstant = INSTANT_FUNDED_ACCOUNTS[0];
      updatePlan({
        program,
        startingBalance: firstInstant.startingBalance,
        maxDrawdownPercent: firstInstant.maxDrawdown / firstInstant.startingBalance * 100,
        profitSplitPercent: firstInstant.profitSplitPercent,
        drawdownMode: "static",
      });
      return;
    }

    updatePlan({
      ...DEFAULT_FUNDED_ACCOUNT_PLAN,
      riskPerTradePercent: plan.riskPerTradePercent,
      minimumRewardRisk: plan.minimumRewardRisk,
      planningHorizonDays: plan.planningHorizonDays,
    });
  }

  function changeInstantBalance(balance: number) {
    const account = INSTANT_FUNDED_ACCOUNTS.find(
      (item) => item.startingBalance === balance
    );
    if (!account) return;
    updatePlan({
      startingBalance: account.startingBalance,
      maxDrawdownPercent: account.maxDrawdown / account.startingBalance * 100,
      profitSplitPercent: account.profitSplitPercent,
    });
  }

  const calendarDays = today ? nextCalendarDays(today, 7) : [];

  return (
    <section className="panel strategy-plan-panel">
      <div className="strategy-plan-heading">
        <div>
          <div className="eyebrow">MY STRATEGY · EVALUATION PLAN</div>
          <h3>{plan.program === "evaluation" ? "Pass-plan workspace" : "Instant-funded guardrails"}</h3>
          <p>
            Pick an account profile. Progress and the paper bot use that
            account&apos;s equity; switching sizes keeps separate histories.
          </p>
        </div>
        <a
          href="https://www.vestmarkets.com/"
          target="_blank"
          rel="noreferrer"
        >
          Verify Vest rules ↗
        </a>
      </div>

      <div className="plan-controls">
        <label>
          Account type
          <select
            value={plan.program}
            onChange={(event) =>
              selectProgram(event.target.value as FundedAccountPlan["program"])
            }
          >
            <option value="evaluation">Evaluation</option>
            <option value="instant">Instant funded</option>
          </select>
        </label>

        {plan.program === "evaluation" ? (
          <>
            <label>
              Evaluation size ($1k–$100k)
              <select
                value={plan.startingBalance}
                onChange={(event) => {
                  const amount = Number(event.target.value);
                  if (EVALUATION_ACCOUNT_SIZES.includes(amount)) {
                    updatePlan({ startingBalance: amount });
                  }
                }}
              >
                {EVALUATION_ACCOUNT_SIZES.map((amount) => (
                  <option key={amount} value={amount}>{money(amount)}</option>
                ))}
              </select>
            </label>
            <label>
              Profit target
              <select
                value={plan.profitTargetPercent}
                onChange={(event) =>
                  updatePlan({ profitTargetPercent: Number(event.target.value) })
                }
              >
                {Array.from({ length: 16 }, (_, index) => index + 5).map((value) => (
                  <option key={value} value={value}>{value}%</option>
                ))}
              </select>
            </label>
            <label>
              Max drawdown
              <select
                value={plan.maxDrawdownPercent}
                onChange={(event) =>
                  updatePlan({ maxDrawdownPercent: Number(event.target.value) })
                }
              >
                {[6, 7, 8].map((value) => (
                  <option key={value} value={value}>{value}%</option>
                ))}
              </select>
            </label>
            <label>
              Profit split
              <select
                value={plan.profitSplitPercent}
                onChange={(event) =>
                  updatePlan({ profitSplitPercent: Number(event.target.value) })
                }
              >
                {[70, 75, 80, 85, 90, 95].map((value) => (
                  <option key={value} value={value}>{value}%</option>
                ))}
              </select>
            </label>
            <div className="account-rule">
              No firm daily loss limit per your rules; the local paper bot still
              pauses after 2 wins or 2 losses in a day.
            </div>
          </>
        ) : (
          <>
            <label>
              Instant account size
              <select
                value={plan.startingBalance}
                onChange={(event) => changeInstantBalance(Number(event.target.value))}
              >
                {INSTANT_FUNDED_ACCOUNTS.map((account) => (
                  <option key={account.startingBalance} value={account.startingBalance}>
                    {money(account.startingBalance)} · {money(account.maxDrawdown)} drawdown
                  </option>
                ))}
              </select>
            </label>
            <div className="account-rule">
              No evaluation target · 95% profit split · no firm daily loss limit
            </div>
          </>
        )}

        <label>
          Drawdown type
          <select
            value={plan.drawdownMode}
            onChange={(event) =>
              updatePlan({ drawdownMode: event.target.value as FundedAccountPlan["drawdownMode"] })
            }
          >
            <option value="static">Static from starting balance</option>
            <option value="trailing">Trailing from high-water mark</option>
          </select>
        </label>
        <label>
          Risk per paper trade
          <select
            value={plan.riskPerTradePercent}
            onChange={(event) =>
              updatePlan({ riskPerTradePercent: Number(event.target.value) })
            }
          >
            {[0.1, 0.25, 0.5, 0.75, 1].map((value) => (
              <option key={value} value={value}>{value}%</option>
            ))}
          </select>
        </label>
        <label>
          Minimum reward:risk
          <select
            value={plan.minimumRewardRisk}
            onChange={(event) =>
              updatePlan({ minimumRewardRisk: Number(event.target.value) })
            }
          >
            {PAPER_REWARD_RISK_OPTIONS.map((value) => (
              <option key={value} value={value}>1:{value}</option>
            ))}
          </select>
        </label>
        <label>
          Planning pace
          <select
            value={plan.planningHorizonDays}
            onChange={(event) =>
              updatePlan({ planningHorizonDays: Number(event.target.value) })
            }
          >
            {[10, 20, 30].map((value) => (
              <option key={value} value={value}>{value} trading sessions</option>
            ))}
          </select>
        </label>
      </div>

      <div className="plan-progress-grid">
        <article>
          <small>SELECTED ACCOUNT</small>
          <strong>{money(plan.startingBalance)}</strong>
          <span>{plan.program === "evaluation" ? "Evaluation profile" : "Instant funded"}</span>
        </article>
        <article>
          <small>PAPER EQUITY</small>
          <strong>{money(equity)}</strong>
          <span>Same account as the paper bot</span>
        </article>
        <article>
          <small>{plan.program === "evaluation" ? "PROFIT GOAL LEFT" : "PROFIT GOAL"}</small>
          <strong>{remainingTarget === null ? "No eval target" : money(remainingTarget)}</strong>
          <span>
            {progress.profitTarget === null
              ? "Instant-funded account"
              : `${money(progress.profitProgress)} of ${money(progress.profitTarget)} goal`}
          </span>
        </article>
        <article>
          <small>ROOM TO DRAWDOWN FLOOR</small>
          <strong className={progress.drawdownBreached ? "warning" : ""}>
            {money(progress.drawdownRemaining)}
          </strong>
          <span>
            Floor {money(progress.drawdownFloor)} · {money(getMaxDrawdownAmount(plan))} total allowance
          </span>
        </article>
        <article>
          <small>RISK / FULL-RISK REWARD</small>
          <strong>{money(riskAmount)} / {money(projectedReward)}</strong>
          <span>
            {plan.riskPerTradePercent}% risk · 1:{plan.minimumRewardRisk} minimum ·
            targets under {money(PAPER_MIN_PROFIT_TARGET)} are skipped
          </span>
        </article>
        <article>
          <small>PACE GUIDE</small>
          <strong>{pacePerSession === null ? "—" : `${money(pacePerSession)} / session`}</strong>
          <span>Planning estimate, not a daily quota</span>
        </article>
      </div>

      <div className="strategy-catalog">
        <div className="subheading">
          <h4>My strategies</h4>
          <span>{enabledStrategyLabels.length} selected for the paper bot</span>
        </div>
        <div className="strategy-card-grid">
          {PAPER_STRATEGIES.map((strategy) => (
            <article className="strategy-card" key={strategy.id}>
              <label>
                <input
                  type="checkbox"
                  checked={selectedStrategies.includes(strategy.id)}
                  onChange={() => onStrategyToggle(strategy.id)}
                />
                <strong>{strategy.label}</strong>
              </label>
              <StrategyExample strategy={strategy.id} />
              <p>{strategy.setup}</p>
              <small><b>Wait for:</b> {strategy.entryRule}</small>
              <small><b>Manage:</b> {strategy.exitRule}</small>
            </article>
          ))}
        </div>
      </div>

      <div className="plan-calendar">
        <div className="subheading">
          <h4>Next 7-day trading calendar</h4>
          <span>Local dates · Vest perpetuals trade 24/7</span>
        </div>
        {today ? (
          <div className="calendar-grid">
            {calendarDays.map((date, index) => (
              <article className={index === 0 ? "calendar-day today" : "calendar-day"} key={date.toISOString()}>
                <small>{index === 0 ? "TODAY" : index === 1 ? "TOMORROW" : date.toLocaleDateString(undefined, { weekday: "short" }).toUpperCase()}</small>
                <strong>{date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}</strong>
                <span>{selectedStrategies.length ? "Wait for a selected strategy setup" : "No strategy selected · review only"}</span>
                <span>Max risk {money(riskAmount)} · bot pauses after 2 wins or losses</span>
              </article>
            ))}
          </div>
        ) : (
          <p className="plan-note">Loading the local trading calendar…</p>
        )}
      </div>

      <p className="plan-note">
        No firm daily loss limit is set for this profile. The local bot still
        pauses after 2 wins or losses. No daily profit quota: don&apos;t force a
        trade to meet the pace estimate.
        No confirmed setup means no trade. The bot uses only Vest perp scanner
        signals; Coinbase spot-market intelligence is separate. Your
        supplied evaluation ranges need to be checked against the exact Vest
        account terms before purchase. Strategy sketches are educational, not
        live signals or guaranteed results.
      </p>

      <style jsx>{`
        .strategy-plan-panel { margin-top:14px; padding:20px; }
        .strategy-plan-heading { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; }
        .strategy-plan-heading h3 { margin:6px 0; color:#e7f0fb; font-size:17px; }
        .strategy-plan-heading p,.plan-note { color:#91a4bd; font-size:10px; line-height:1.55; margin:4px 0 0; }
        .strategy-plan-heading a { color:#8bf0d1; font-size:10px; white-space:nowrap; }
        .market-universe { display:grid; gap:9px; margin-top:14px; padding:11px; border:1px solid #21354a; border-radius:8px; background:#0a1421; }
        .market-universe > div { display:grid; gap:6px; }
        .market-universe small { color:#8296b1; font-size:8px; letter-spacing:.45px; }
        .market-chip-list { display:flex; flex-wrap:wrap; gap:6px; }
        .market-chip-list button { border:1px solid #2a4057; border-radius:6px; background:#101c2b; color:#aebfd3; padding:6px 8px; font-size:9px; font-weight:700; cursor:pointer; }
        .market-chip-list button.active { border-color:#327c78; background:#17413f; color:#8bf0d1; }
        .market-chip-list button:disabled { cursor:not-allowed; opacity:.5; }
        .plan-controls { display:grid; grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:10px; margin-top:16px; }
        .plan-controls label { display:grid; align-content:start; gap:5px; color:#91a4bd; font-size:9px; font-weight:700; }
        .plan-controls input,.plan-controls select { width:100%; min-width:0; min-height:34px; border:1px solid #2a4057; border-radius:7px; background:#0b1522; color:#e2ecf8; padding:7px 8px; font-size:10px; }
        .account-rule { align-self:center; color:#aab9cc; font-size:10px; line-height:1.5; }
        .plan-progress-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(155px,1fr)); gap:8px; margin-top:14px; }
        .plan-progress-grid article { display:grid; gap:4px; min-width:0; padding:10px; border:1px solid #21354a; border-radius:8px; background:#0a1421; }
        .plan-progress-grid small,.strategy-card small { color:#8296b1; font-size:8px; letter-spacing:.35px; }
        .plan-progress-grid strong { color:#dce8f7; font-size:13px; overflow-wrap:anywhere; }
        .plan-progress-grid span { color:#91a4bd; font-size:9px; line-height:1.4; }
        .plan-progress-grid .warning { color:#ff8585; }
        .strategy-catalog,.plan-calendar { margin-top:17px; }
        .subheading { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:9px; }
        .subheading h4 { margin:0; color:#dce8f7; font-size:12px; }
        .subheading span { color:#8195ae; font-size:9px; }
        .strategy-card-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:9px; }
        .strategy-card { display:grid; align-content:start; gap:7px; padding:10px; border:1px solid #21354a; border-radius:8px; background:#0a1421; }
        .strategy-card label { display:flex; align-items:center; gap:7px; color:#dce8f7; font-size:10px; }
        .strategy-card input,.strategy-card label input { accent-color:#45c99d; }
        .strategy-card svg { width:100%; height:72px; border-radius:5px; background:#0d1928; }
        .strategy-card svg text { fill:#8da1ba; font-size:7px; }
        .strategy-card .price { fill:none; stroke:#8bf0d1; stroke-width:2; }
        .strategy-card .level { stroke:#c99c5a; stroke-width:1; stroke-dasharray:4 3; }
        .strategy-card .retest { fill:none; stroke:#5ca9ef; stroke-width:1.5; }
        .strategy-card .ema-slow { fill:none; stroke:#e3a949; stroke-width:1.5; }
        .strategy-card .ema-fast { fill:none; stroke:#56bfe0; stroke-width:1.5; }
        .strategy-card .wick { stroke:#cbd8e8; stroke-width:1; }
        .strategy-card .mark { fill:#ffca76; stroke:#0d1928; stroke-width:1; }
        .strategy-card p { margin:0; color:#c3d1e2; font-size:9px; line-height:1.45; }
        .strategy-card > small { line-height:1.45; }
        .strategy-card > small b { color:#afc3d9; }
        .calendar-grid { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:7px; }
        .calendar-day { display:grid; align-content:start; gap:6px; min-width:0; padding:8px; border:1px solid #21354a; border-radius:7px; background:#0a1421; }
        .calendar-day.today { border-color:#327c78; background:#102a2a; }
        .calendar-day small { color:#8da1ba; font-size:8px; }
        .calendar-day strong { color:#e1ebf7; font-size:11px; }
        .calendar-day span { color:#aab9cc; font-size:8px; line-height:1.4; }
        .plan-note { margin-top:12px; }
        @media(max-width:900px) { .calendar-grid { grid-template-columns:repeat(4,minmax(0,1fr)); } }
        @media(max-width:600px) {
          .strategy-plan-panel { padding:14px; }
          .strategy-plan-heading { flex-direction:column; }
          .calendar-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
        }
      `}</style>
    </section>
  );
}
