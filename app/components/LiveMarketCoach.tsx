"use client";

import { useEffect, useMemo, useState } from "react";
import type { LocalAnalysis } from "../lib/local-intelligence";

type Props = {
  market: string;
  timeframe: string;
  analysis?: LocalAnalysis;
  lastUpdated?: string;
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
  analysis,
  lastUpdated,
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
    : stale
    ? "STALE · scanner candles are old"
    : analysis
    ? "DELAYED · Coinbase OHLCV scan"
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
    <section className="live-coach panel" aria-live="polite">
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
          </span>
        </div>
      </div>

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
        Data provider supports the listed Coinbase crypto pairs. NAS100, US30, and forex are unavailable until a validated market-data source is connected.
      </small>

      <style jsx>{`
        .live-coach { margin: 14px 0 18px; padding: 16px; }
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
        .coach-scenarios { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; margin-top:10px; }
        .scenario-long { border-left:3px solid #35c99a !important; }
        .scenario-short { border-left:3px solid #ef6b78 !important; }
        .scenario-wait { border-left:3px solid #e6b85c !important; }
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
        @media(max-width:760px) { .coach-brief,.coach-scenarios { grid-template-columns:1fr; } }
      `}</style>
    </section>
  );
}
