"use client";

import { useEffect, useState } from "react";
import {
  calculatePositionMetrics,
  parsePositiveNumber,
  type PositionDirection,
} from "../lib/position-measurement";

type Direction = PositionDirection;
type Setup = {
  direction: Direction;
  stage: string;
  entryZone?: { low: number; high: number } | null;
  stopLoss?: number | null;
  target1?: number | null;
  target2?: number | null;
};

type EditablePlan = {
  entry: string;
  stopLoss: string;
  target1: string;
  target2: string;
  target3: string;
  accountSize: string;
  riskPercent: string;
  edited: boolean;
};

export type PositionPlan = {
  entry: number | null;
  stopLoss: number | null;
  targets: Array<number | null>;
};

type Props = {
  setups: Setup[];
  lastPrice: number | null;
  onPlansChange: (plans: Record<Direction, PositionPlan>) => void;
};

const DIRECTIONS: Direction[] = ["LONG", "SHORT"];

function formatPrice(value: number | null) {
  return value == null
    ? "—"
    : value.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

function getDefaultPlan(direction: Direction, setup: Setup | undefined, lastPrice: number | null): EditablePlan {
  const activeSetup = setup && ![
    "WATCHING",
    "INVALIDATED",
    "SETUP STALE",
    "INVALID PLAN",
    "TARGET REACHED · REASSESS",
  ].includes(setup.stage)
    ? setup
    : undefined;
  const entry = activeSetup?.entryZone
    ? (activeSetup.entryZone.low + activeSetup.entryZone.high) / 2
    : lastPrice;
  const stop = activeSetup?.stopLoss ?? null;
  const risk = entry !== null && stop !== null ? Math.abs(entry - stop) : null;
  const sign = direction === "LONG" ? 1 : -1;
  return {
    entry: entry?.toString() ?? "",
    stopLoss: stop?.toString() ?? "",
    target1: activeSetup?.target1?.toString() ?? "",
    target2: activeSetup?.target2?.toString() ?? "",
    target3: risk && entry !== null
      ? String(entry + sign * risk * 3)
      : "",
    accountSize: "10000",
    riskPercent: "1",
    edited: false,
  };
}

function toPositionPlan(direction: Direction, plan: EditablePlan): PositionPlan {
  const entry = parsePositiveNumber(plan.entry);
  const rawStopLoss = parsePositiveNumber(plan.stopLoss);
  const stopLoss = entry !== null && rawStopLoss !== null &&
      (direction === "LONG" ? rawStopLoss < entry : rawStopLoss > entry)
    ? rawStopLoss
    : null;
  return {
    entry,
    stopLoss,
    targets: [plan.target1, plan.target2, plan.target3].map((value) => {
      const target = parsePositiveNumber(value);
      return entry !== null && target !== null &&
          (direction === "LONG" ? target > entry : target < entry)
        ? target
        : null;
    }),
  };
}

export default function PositionMeasurement({
  setups,
  lastPrice,
  onPlansChange,
}: Props) {
  const [plans, setPlans] = useState<Record<Direction, EditablePlan>>(() => ({
    LONG: getDefaultPlan("LONG", setups.find((setup) => setup.direction === "LONG"), lastPrice),
    SHORT: getDefaultPlan("SHORT", setups.find((setup) => setup.direction === "SHORT"), lastPrice),
  }));

  useEffect(() => {
    setPlans((current) => {
      const next = { ...current };
      for (const direction of DIRECTIONS) {
        if (current[direction].edited) continue;
        next[direction] = getDefaultPlan(
          direction,
          setups.find((setup) => setup.direction === direction),
          lastPrice
        );
      }
      return next;
    });
  }, [lastPrice, setups]);

  useEffect(() => {
    onPlansChange({
      LONG: toPositionPlan("LONG", plans.LONG),
      SHORT: toPositionPlan("SHORT", plans.SHORT),
    });
  }, [onPlansChange, plans]);

  function updatePlan(direction: Direction, key: keyof EditablePlan, value: string) {
    setPlans((current) => ({
      ...current,
      [direction]: { ...current[direction], [key]: value, edited: true },
    }));
  }

  return (
    <section className="position-planner" aria-label="Editable long and short position measurement">
      <div className="planner-heading">
        <div>
          <strong>POSITION MEASUREMENT</strong>
          <span>Editable scenarios · no order execution</span>
        </div>
        <span>Green = potential reward · red = potential risk</span>
      </div>
      <div className="planner-grid">
        {DIRECTIONS.map((direction) => {
          const plan = plans[direction];
          const metrics = calculatePositionMetrics(direction, plan);
          const directionClass = direction === "LONG" ? "long" : "short";
          return (
            <article className={`planner-card ${directionClass}`} key={direction}>
              <h4>{direction} POSITION</h4>
              <div className="planner-inputs">
                {([
                  ["entry", "Entry"],
                  ["stopLoss", "Stop loss"],
                  ["target1", "TP1"],
                  ["target2", "TP2"],
                  ["target3", "TP3"],
                  ["accountSize", "Account $"],
                  ["riskPercent", "Risk %"],
                ] as const).map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={plan[key]}
                      onChange={(event) => updatePlan(direction, key, event.target.value)}
                    />
                  </label>
                ))}
              </div>
              {metrics ? (
                <div className="planner-results">
                  <span><small>POSITION SIZE</small><strong>{metrics.quantity.toLocaleString("en-US", { maximumFractionDigits: 6 })} units</strong></span>
                  <span><small>NOTIONAL / LEVERAGE</small><strong>${formatPrice(metrics.notional)} · {metrics.leverage.toFixed(2)}×</strong></span>
                  <span className="risk-result"><small>DOLLAR RISK</small>                  <strong>${formatPrice(metrics.riskDollars)}</strong></span>
                  <span><small>ACCOUNT RISK</small><strong>{metrics.accountRiskPercent.toFixed(2)}%</strong></span>
                  {metrics.targetResults.map((target, index) => (
                    <span className="reward-result" key={`target-${index + 1}`}>
                      <small>TP{index + 1} · {target ? `${target.ratio.toFixed(2)}R` : "not set"}</small>
                      <strong>{target ? `$${formatPrice(target.dollars)}` : "—"}</strong>
                    </span>
                  ))}
                </div>
              ) : (
                <small className="planner-validation">Enter a positive entry, correctly sided stop, and account risk to calculate size.</small>
              )}
            </article>
          );
        })}
      </div>
      <style jsx>{`
        .position-planner { margin:10px 0 12px; border:1px solid #26394d; border-radius:8px; background:#0b1522; padding:11px; }
        .planner-heading { display:flex; justify-content:space-between; gap:9px; flex-wrap:wrap; color:#91a4bd; font-size:9px; }
        .planner-heading div { display:grid; gap:4px; }
        .planner-heading strong { color:#dce8f7; font-size:10px; letter-spacing:.6px; }
        .planner-heading span { color:#71849e; }
        .planner-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; margin-top:9px; }
        .planner-card { min-width:0; border:1px solid #26394d; border-left:3px solid #35c99a; border-radius:7px; padding:9px; background:#101c2b; }
        .planner-card.short { border-left-color:#ef6b78; }
        .planner-card h4 { margin:0 0 8px; color:#35c99a; font-size:9px; letter-spacing:.6px; }
        .planner-card.short h4 { color:#ef6b78; }
        .planner-inputs { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px; }
        .planner-inputs label { display:grid; gap:4px; min-width:0; color:#8295ad; font-size:8px; }
        .planner-inputs input { width:100%; min-width:0; box-sizing:border-box; border:1px solid #2a4057; border-radius:4px; background:#09121f; color:#edf3ff; padding:6px 5px; font-size:9px; }
        .planner-results { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; margin-top:8px; }
        .planner-results span { display:grid; gap:3px; border:1px solid #26394d; border-radius:5px; padding:6px; min-width:0; }
        .planner-results small { color:#71849e; font-size:7px; letter-spacing:.3px; }
        .planner-results strong { color:#dce8f7; font-size:9px; overflow-wrap:anywhere; }
        .planner-results .risk-result strong { color:#ef8790; }
        .planner-results .reward-result strong { color:#69ddb5; }
        .planner-validation { display:block; margin-top:8px; color:#d6b678; font-size:8px; line-height:1.5; }
        @media(max-width:620px) { .planner-grid { grid-template-columns:1fr; } }
      `}</style>
    </section>
  );
}
