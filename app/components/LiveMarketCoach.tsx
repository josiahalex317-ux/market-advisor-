"use client";

import { useEffect, useMemo, useState } from "react";
import type { LocalAnalysis } from "../lib/local-intelligence";

type Props = {
  market: string;
  timeframe: string;
  provider?: "Vest Markets" | "Coinbase Exchange" | "Alpaca IEX";
  analysis?: LocalAnalysis;
  lastUpdated?: string;
  loading?: boolean;
  stale: boolean;
  error?: string;
};

function price(value: number | null | undefined) {
  return value == null || !Number.isFinite(value)
    ? "Not available"
    : `$${value.toLocaleString("en-US", { maximumFractionDigits: 6 })}`;
}

function eventMessage(market: string, timeframe: string, event: LocalAnalysis["events"][number]) {
  const action = {
    "LIQUIDITY SWEEP": "swept a confirmed recent swing",
    BOS: "confirmed a break of structure",
    CHoCH: "confirmed a possible change in structure",
    "FVG FORMED": "formed a fair-value gap",
    "FVG RETEST": "retested the fair-value gap",
    "SETUP INVALIDATED": "invalidated the setup",
    "LEVEL APPROACH": "approached a monitored setup level",
  }[event.type];
  return `${market} ${timeframe}: ${event.detail ?? `price ${action} near ${price(event.price)}`}. Current rule-based stage: ${event.stage}.`;
}

export default function LiveMarketCoach({
  market,
  timeframe,
  provider = "Vest Markets",
  analysis,
  lastUpdated,
  loading = false,
  stale,
  error,
}: Props) {
  const [notificationPermission, setNotificationPermission] = useState("default");
  const [latestAlert, setLatestAlert] = useState("");
  const [browserNotificationsSupported, setBrowserNotificationsSupported] = useState(false);

  useEffect(() => {
    setBrowserNotificationsSupported("Notification" in window);
    if ("Notification" in window) setNotificationPermission(Notification.permission);
  }, []);

  useEffect(() => {
    if (!analysis || stale || error || analysis.events.length === 0) return;
    const event = [...analysis.events].sort((left, right) => right.time - left.time)[0];
    const intervalSeconds = ({ "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1D": 86400 } as Record<string, number>)[timeframe] ?? 300;
    if (Date.now() / 1000 - event.time > intervalSeconds * 2) return;

    const storageKey = "ma-coach-notified-events";
    let seen: string[] = [];
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
          seen = parsed;
        }
      }
    } catch {
      seen = [];
    }
    if (seen.includes(event.id)) return;

    const message = eventMessage(market, timeframe, event);
    setLatestAlert(message);
    const nextSeen = [...seen, event.id].slice(-100);
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextSeen));
    } catch {
      // In-app alert remains available when browser storage is disabled.
    }
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("Market Advisor — Live Coach", { body: message });
    }
  }, [analysis, error, market, stale, timeframe]);

  const status = error
    ? analysis
      ? "UNAVAILABLE · last successful scan retained"
      : "UNAVAILABLE · no scan for this selection"
    : loading
    ? `${provider.toUpperCase()} · SCANNING`
    : stale
    ? "STALE · scanner candles are old"
    : analysis
    ? `${provider.toUpperCase()} · OHLCV scan`
    : "WAITING FOR DATA";
  const statusClass = error || stale ? "status-warning" : "status-connected";
  const supportResistance = useMemo(() => [
    ["Support", analysis?.support],
    ["Resistance", analysis?.resistance],
    ["Previous day high", analysis?.previousDayHigh],
    ["Previous day low", analysis?.previousDayLow],
    ["Current day high", analysis?.currentDayHigh],
    ["Current day low", analysis?.currentDayLow],
  ] as const, [analysis]);

  async function enableNotifications() {
    if (!("Notification" in window)) return;
    setNotificationPermission(await Notification.requestPermission());
  }

  return (
    <section id="coach" className="live-coach" aria-live="polite">
      <div className="coach-heading">
        <div>
          <div className="eyebrow">MARKET ADVISOR — LIVE COACH</div>
          <h3>{market} · {timeframe}</h3>
        </div>
        <div className={`coach-status ${statusClass}`}>{status}</div>
      </div>

      <div className="coach-brief">
        <div>
          <small>CURRENT DIRECTION</small>
          <strong>{analysis?.direction ?? "Unavailable"}</strong>
          <span>Last confirmed close: {price(analysis?.indicators.close)}</span>
          <span>
            Higher timeframe: {analysis?.multiTimeframe.higherTimeframeDirection ?? "Unavailable"}
            {analysis?.multiTimeframe.conflicting ? " · conflicts with entry timeframe" : ""}
          </span>
        </div>
        <div>
          <small>WHAT JUST HAPPENED?</small>
          <strong>{analysis?.whatHappened ?? "Waiting for confirmed candle data."}</strong>
          <span>{analysis?.whyItMatters ?? "No local market interpretation is available yet."}</span>
        </div>
        <div>
          <small>WHAT AM I WAITING FOR?</small>
          <strong>{analysis?.whatToWaitFor ?? "Waiting for scanner data."}</strong>
          <span>
            Next reference: {price(analysis?.nextKeyLevel)} · RSI 14:{" "}
            {analysis?.indicators.rsi14 == null ? "—" : analysis.indicators.rsi14.toFixed(1)} · ATR 14:{" "}
            {price(analysis?.indicators.atr14)}
            {" "}· Volume / 20: {analysis?.indicators.volumeRatio20 == null
              ? "unavailable"
              : `${analysis.indicators.volumeRatio20.toFixed(2)}× average`}
          </span>
        </div>
      </div>

      {analysis?.marketStructure && (
        <div className="structure-summary" aria-label="Confirmed market structure">
          <div>
            <small>SWING STRUCTURE · 50-CANDLE RANGE</small>
            <strong>{analysis.marketStructure.swingPattern}</strong>
            <span>Highs {analysis.marketStructure.highSequence} · lows {analysis.marketStructure.lowSequence}</span>
          </div>
          <div>
            <small>VALUE LOCATION</small>
            <strong>{analysis.marketStructure.valueZone.toUpperCase()}</strong>
            <span>
              External range {price(analysis.marketStructure.externalLiquidityLow)} –{" "}
              {price(analysis.marketStructure.externalLiquidityHigh)} · EQ {price(analysis.marketStructure.equilibrium)}
            </span>
          </div>
          <div>
            <small>LIQUIDITY REFERENCES</small>
            <strong>
              External H/L {price(analysis.marketStructure.externalLiquidityHigh)} / {price(analysis.marketStructure.externalLiquidityLow)}
            </strong>
            <span>
              Internal H/L {price(analysis.marketStructure.internalLiquidityHigh)} / {price(analysis.marketStructure.internalLiquidityLow)}
            </span>
          </div>
          <div>
            <small>EQUAL SWINGS · TOLERANCE {price(analysis.marketStructure.equalLevelTolerance)}</small>
            <strong>EQH {price(analysis.marketStructure.equalHigh)}</strong>
            <span>EQL {price(analysis.marketStructure.equalLow)}</span>
          </div>
          <small className="structure-asof">
            Confirmed {timeframe} candle: {analysis.marketStructure.asOf == null
              ? "time unavailable"
              : new Date(analysis.marketStructure.asOf * 1000).toISOString()} UTC · equal-level tolerance uses 0.1 ATR or 0.05% of price, whichever is larger.
          </small>
        </div>
      )}

      <div className="coach-scenarios">
        <div className="scenario-long">
          <small>LONG SCENARIO</small>
          <span>{analysis?.longScenario ?? "No confirmed scenario available."}</span>
        </div>
        <div className="scenario-short">
          <small>SHORT SCENARIO</small>
          <span>{analysis?.shortScenario ?? "No confirmed scenario available."}</span>
        </div>
        <div className="scenario-wait">
          <small>READINESS / INVALIDATION</small>
          <span>{analysis?.readiness ?? "No readiness assessment available."}</span>
          <span>{analysis?.invalidation ?? "No invalidation level available."}</span>
        </div>
      </div>

      {analysis?.setupQuality.length ? (
        <section className="coach-quality" aria-label="Setup quality evidence">
          <div className="quality-heading">
            <strong>SETUP QUALITY · EVIDENCE, NOT A TRADE SIGNAL</strong>
            <span>Missing mandatory checks always keep the decision at WAIT.</span>
          </div>
          <div className="quality-setups">
            {analysis.setupQuality.map((setup) => (
              <article className="quality-setup" key={setup.direction}>
                <div className="quality-summary">
                  <strong className={setup.direction === "LONG" ? "quality-long" : "quality-short"}>
                    {setup.direction} · {setup.score}/100
                  </strong>
                  <span className={setup.decision === "WAIT" ? "quality-wait" : setup.decision === "DISCARD" ? "quality-discard" : "quality-review"}>
                    {setup.decision}
                  </span>
                </div>
                <ul>
                  {setup.components.map((component) => (
                    <li key={component.key} className={component.passed ? "quality-passed" : "quality-missing"}>
                      <span>{component.passed ? "Confirmed" : "Missing"}</span>
                      <div>
                        <strong>{component.label} · {component.points} pts</strong>
                        <small>{component.explanation}</small>
                      </div>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <div className="coach-levels">
        {supportResistance.map(([label, value]) => (
          <span key={label}>
            <small>{label}</small>
            <strong>{price(value)}</strong>
          </span>
        ))}
        {analysis?.keyLevels
          .filter((level) => level.kind === "setup")
          .slice(0, 14)
          .map((level) => (
            <span key={`${level.label}-${level.price}`}>
              <small>{level.label}</small>
              <strong>{price(level.price)}</strong>
            </span>
          ))}
      </div>

      <div className="coach-bottom">
        <span>
          LOCAL RULE-BASED · confirmed candles only for structure · refreshed {lastUpdated || "not yet"}.
          Forecast levels are conditional; no probabilities or real orders.
        </span>
        {browserNotificationsSupported && (
          <button type="button" onClick={() => void enableNotifications()}>
            {notificationPermission === "granted"
              ? "Browser alerts enabled"
              : notificationPermission === "denied"
              ? "Browser alerts blocked"
              : "Enable browser alerts"}
          </button>
        )}
      </div>
      {latestAlert && <div className="coach-alert">{latestAlert}</div>}
      <div className="coach-timeframes">
        {analysis?.multiTimeframe.timeframes.map((frame) => (
          <span key={frame.timeframe} className={frame.stale || !frame.available ? "timeframe-unavailable" : ""}>
            {frame.timeframe}: {frame.available ? frame.direction : "unavailable"}
            {frame.stale ? " · stale" : ""}
          </span>
        ))}
      </div>
      <small className="coach-provider-note">
        {provider === "Coinbase Exchange"
          ? `Coinbase ${market} spot · analysis uses confirmed candles; the chart also shows live ticker updates.`
          : provider === "Alpaca IEX"
            ? `Alpaca IEX · live stock trades with confirmed-candle analysis; IEX is not consolidated SIP coverage.`
            : "Vest Markets perpetual · scanner and paper-trading signals use this selected market."}
      </small>

      <style jsx>{`
        .live-coach { margin: 14px 0 18px; padding: 14px 0; border-top:1px solid #23354a; border-bottom:1px solid #23354a; }
        .coach-heading { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; }
        .coach-heading h3 { margin:5px 0 0; color:#e6edf7; font-size:17px; }
        .coach-status { border-radius:20px; padding:6px 9px; font-size:9px; font-weight:800; letter-spacing:.4px; }
        .status-connected { color:#78e5d8; background:#123b39; }
        .status-warning { color:#ffd27c; background:#41321a; }
        .coach-brief { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; margin-top:14px; }
        .coach-brief > div,.coach-scenarios > div { display:grid; align-content:start; gap:6px; min-width:0; border:1px solid #26394d; border-radius:8px; background:#101c2b; padding:11px; }
        .coach-brief small,.coach-scenarios small,.coach-levels small { color:#7f91aa; font-size:9px; font-weight:800; letter-spacing:.55px; }
        .coach-brief strong { color:#e3edf8; font-size:11px; line-height:1.55; }
        .coach-brief span,.coach-scenarios span { color:#aab9cc; font-size:10px; line-height:1.6; }
        .structure-summary { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; margin-top:10px; }
        .structure-summary > div { display:grid; align-content:start; gap:4px; min-width:0; padding:9px; border:1px solid #26394d; border-radius:7px; background:#0d1724; }
        .structure-summary > div > small { color:#7f91aa; font-size:8px; font-weight:800; letter-spacing:.35px; }
        .structure-summary strong { color:#dce8f7; font-size:10px; overflow-wrap:anywhere; }
        .structure-summary span { color:#91a4bd; font-size:9px; line-height:1.45; overflow-wrap:anywhere; }
        .structure-asof { grid-column:1/-1; color:#71849e; font-size:8px; line-height:1.5; }
        .coach-scenarios { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; margin-top:10px; }
        .scenario-long { border-left:3px solid #35c99a !important; }
        .scenario-short { border-left:3px solid #ef6b78 !important; }
        .scenario-wait { border-left:3px solid #e6b85c !important; }
        .coach-quality { margin-top:12px; border-top:1px solid #26394d; padding-top:12px; }
        .quality-heading { display:flex; justify-content:space-between; align-items:baseline; gap:8px; flex-wrap:wrap; margin-bottom:8px; }
        .quality-heading strong { color:#91a4bd; font-size:9px; letter-spacing:.6px; }
        .quality-heading > span { color:#71849e; font-size:9px; }
        .quality-setups { display:grid; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); gap:10px; }
        .quality-setup { min-width:0; border:1px solid #26394d; border-radius:7px; background:#0d1724; padding:10px; }
        .quality-summary { display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:7px; }
        .quality-summary > strong { font-size:11px; }
        .quality-long { color:#35c99a; }
        .quality-short { color:#ef6b78; }
        .quality-summary > span { font-size:9px; font-weight:800; }
        .quality-wait { color:#e6b85c; }
        .quality-discard { color:#ef6b78; }
        .quality-review { color:#78e5d8; }
        .quality-setup ul { display:grid; gap:6px; list-style:none; margin:0; padding:0; }
        .quality-setup li { display:grid; grid-template-columns:62px minmax(0,1fr); align-items:start; gap:7px; border-top:1px solid #1e2e41; padding-top:6px; }
        .quality-setup li > span { font-size:8px; font-weight:800; text-transform:uppercase; }
        .quality-passed > span { color:#35c99a; }
        .quality-missing > span { color:#e6b85c; }
        .quality-setup li > div { display:grid; gap:2px; min-width:0; }
        .quality-setup li strong { color:#d5dfeb; font-size:9px; }
        .quality-setup li small { color:#8194ac; font-size:9px; line-height:1.45; }
        .coach-levels { display:flex; flex-wrap:wrap; gap:7px; margin:10px 0; }
        .coach-levels > span { display:grid; gap:3px; border:1px solid #26394d; border-radius:6px; padding:7px 9px; background:#0d1724; }
        .coach-levels strong { color:#dce8f7; font-size:10px; }
        .coach-bottom { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; color:#71849e; font-size:9px; }
        .coach-bottom button { border:1px solid #2d7b70; background:#123b39; color:#78e5d8; padding:7px 9px; border-radius:6px; font-size:9px; cursor:pointer; }
        .coach-alert { margin-top:9px; border:1px solid #316d68; background:#12302f; color:#a5ece1; border-radius:7px; padding:9px 11px; font-size:10px; }
        .coach-timeframes { display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; }
        .coach-timeframes span { border:1px solid #26394d; border-radius:5px; padding:5px 7px; color:#aab9cc; font-size:9px; }
        .coach-timeframes .timeframe-unavailable { color:#edbd79; }
        .coach-provider-note { display:block; margin-top:9px; color:#71849e; font-size:9px; line-height:1.6; }
        @media(max-width:760px) { .coach-brief,.coach-scenarios { grid-template-columns:1fr; } .structure-summary { grid-template-columns:1fr 1fr; } }
      `}</style>
    </section>
  );
}
