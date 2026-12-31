"use client";

import { useCallback, useEffect, useState } from "react";

type PaperBotStatus = {
  mode: "paper";
  accountStatus: string;
  currency: string;
  equity: number;
  buyingPower: number;
  openPositions: Array<{
    symbol: string;
    side: string;
    qty: string;
    entryPrice: string;
    currentPrice: string;
    marketValue: string;
    unrealizedPnl: string;
  }>;
  managedTrades: Array<{
    symbol: string;
    strategy: string;
    status: string;
    stopLoss: number;
    targetPrice: number;
    error: string | null;
  }>;
  enabled: boolean;
  maxOrderNotional: number;
  dailyLossLimit: number;
  maxOpenPositions: number;
  lossLocked: boolean;
  lastCycleAt: string | null;
  lastError: string | null;
  events: Array<{ at: string; kind: string; message: string }>;
};

function money(value: number | string | null | undefined) {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? parsed.toLocaleString("en-US", { style: "currency", currency: "USD" })
    : "Unavailable";
}

export default function AlpacaPaperPanel() {
  const [status, setStatus] = useState<PaperBotStatus | null>(null);
  const [password, setPassword] = useState("");
  const [passwordConfigured, setPasswordConfigured] = useState<boolean | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/paper-bot", { cache: "no-store" });
      const data = await response.json();
      if (response.status === 401) {
        setAuthenticated(false);
        setStatus(null);
        setError("");
        return;
      }
      if (!response.ok) {
        throw new Error(data.error || "Could not load Alpaca paper status.");
      }
      setAuthenticated(true);
      setStatus(data as PaperBotStatus);
      setError("");
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not load Alpaca paper status."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    let active = true;
    void fetch("/api/paper-bot/session", { cache: "no-store" })
      .then(async (response) => response.ok
        ? await response.json() as { passwordConfigured?: unknown }
        : null)
      .then((data) => {
        if (active && typeof data?.passwordConfigured === "boolean") {
          setPasswordConfigured(data.passwordConfigured);
        }
      })
      .catch(() => {
        if (active) setPasswordConfigured(null);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const timer = window.setInterval(() => void loadStatus(), 10_000);
    return () => window.clearInterval(timer);
  }, [authenticated, loadStatus]);

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/paper-bot/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Paper dashboard login failed.");
      }
      setPassword("");
      await loadStatus();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Paper dashboard login failed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function setBotEnabled(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/paper-bot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not update paper bot.");
      }
      await loadStatus();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not update paper bot."
      );
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      const response = await fetch("/api/paper-bot/session", {
        method: "DELETE",
      });
      if (!response.ok) {
        throw new Error("Could not lock the paper dashboard.");
      }
      setAuthenticated(false);
      setStatus(null);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not lock the paper dashboard."
      );
    }
  }

  return (
    <section id="paper-bot" className="panel alpaca-panel" aria-labelledby="alpaca-panel-heading">
      <div className="alpaca-heading">
        <div>
          <div className="eyebrow">ALPACA · PAPER ACCOUNT ONLY</div>
          <h3 id="alpaca-panel-heading">Automated paper bot</h3>
          <p>
            Automatic entries run on the separate worker. Pausing stops new
            entries; open positions continue to be monitored for exits.
            The worker scans all supported crypto pairs on closed one-minute
            candles; chart strategy toggles do not change its approved rules.
          </p>
        </div>
        {authenticated && (
          <button type="button" className="alpaca-logout" onClick={() => void logout()}>
            Log out
          </button>
        )}
      </div>

      {passwordConfigured === false && !authenticated && (
        <div className="alpaca-warning" role="status">
          Dashboard access is not configured. Add PAPER_BOT_PANEL_PASSWORD in
          your Vercel project&apos;s Environment Variables, then redeploy. Keep
          the value private; it cannot be recovered from this page.
        </div>
      )}

      {loading ? (
        <div className="alpaca-state">Checking paper-bot status…</div>
      ) : !authenticated ? (
        <form className="alpaca-login" onSubmit={(event) => void login(event)}>
          <label>
            Paper dashboard password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter password"
            />
          </label>
          <button type="submit" className="primary-action" disabled={busy || !password || passwordConfigured === false}>
            {busy ? "Unlocking…" : "Unlock paper controls"}
          </button>
        </form>
      ) : status ? (
        <>
          <div className="alpaca-status-row">
            <div className={`bot-state ${status.enabled ? "running" : ""}`}>
              <span className="online-dot" />
              {status.enabled ? "AUTO PAPER ENTRIES ON" : "NEW ENTRIES PAUSED"}
            </div>
            <button
              type="button"
              className={status.enabled ? "pause-bot" : "start-bot"}
              disabled={busy || (status.lossLocked && !status.enabled)}
              onClick={() => void setBotEnabled(!status.enabled)}
            >
              {busy
                ? "Updating…"
                : status.enabled
                ? "Pause new entries"
                : status.lossLocked
                ? "Daily loss limit reached"
                : "Start automatic paper trading"}
            </button>
          </div>

          <div className="alpaca-metrics">
            <div><small>PAPER EQUITY</small><strong>{money(status.equity)}</strong></div>
            <div><small>NON-MARGIN BUYING POWER</small><strong>{money(status.buyingPower)}</strong></div>
            <div><small>OPEN POSITIONS</small><strong>{status.openPositions.length} / {status.maxOpenPositions}</strong></div>
            <div><small>MAX ORDER NOTIONAL</small><strong>{money(status.maxOrderNotional)}</strong></div>
          </div>

          {status.lossLocked && (
            <div className="alpaca-warning">
              Daily account-equity drawdown limit reached. New entries are locked
              until the next UTC day; existing positions remain monitored.
            </div>
          )}
          {status.lastError && (
            <div className="alpaca-warning">Worker error: {status.lastError}</div>
          )}

          {status.openPositions.length > 0 && (
            <div className="alpaca-positions">
              <h4>Alpaca paper positions</h4>
              {status.openPositions.map((position) => (
                <div className="alpaca-position" key={position.symbol}>
                  <strong>{position.symbol} · {position.side}</strong>
                  <span>{position.qty} · entry {money(position.entryPrice)}</span>
                  <span>
                    mark {money(position.currentPrice)} · unrealized{" "}
                    <b className={Number(position.unrealizedPnl) >= 0 ? "positive" : "negative"}>
                      {money(position.unrealizedPnl)}
                    </b>
                  </span>
                </div>
              ))}
            </div>
          )}

          {status.managedTrades.length > 0 && (
            <div className="alpaca-positions">
              <h4>Worker-managed exits</h4>
              {status.managedTrades.map((trade) => (
                <div className="alpaca-position" key={`${trade.symbol}-${trade.strategy}`}>
                  <strong>{trade.symbol} · {trade.strategy}</strong>
                  <span>{trade.status}{trade.error ? ` · ${trade.error}` : ""}</span>
                  <span>
                    Stop {money(trade.stopLoss)} · 1R target {money(trade.targetPrice)}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="alpaca-events">
            <h4>Worker activity · UTC</h4>
            <small>
              Last cycle: {status.lastCycleAt || "not yet"} · daily loss cap:{" "}
              {money(status.dailyLossLimit)}
            </small>
            {status.events.slice(0, 6).map((event, index) => (
              <div className="alpaca-event" key={`${event.at}-${index}`}>
                <span>{new Date(event.at).toLocaleTimeString()}</span>
                <strong className={event.kind === "error" ? "negative" : ""}>
                  {event.message}
                </strong>
              </div>
            ))}
            {status.events.length === 0 && (
              <div className="alpaca-state">No worker activity yet.</div>
            )}
          </div>

          <p className="alpaca-disclaimer">
            The worker uses one-minute closed Coinbase candles for signals and
            Alpaca paper prices for exit checks. Crypto shorts are ignored.
            Automated exits are market orders submitted by the worker, not
            exchange-hosted stop orders; if the worker is offline, they will not
            be monitored until it returns.
          </p>
        </>
      ) : (
        <div className="alpaca-state">
          The paper worker status is unavailable. Check its URL, secret, and
          health before starting it.
        </div>
      )}

      {error && <div className="alpaca-warning" role="alert">{error}</div>}

      <style jsx>{`
        .alpaca-panel { margin-top:15px; padding:21px; }
        .alpaca-heading { display:flex; justify-content:space-between; align-items:flex-start; gap:15px; }
        .alpaca-heading h3 { margin:8px 0; font-size:19px; }
        .alpaca-heading p,.alpaca-disclaimer { color:#91a4bd; font-size:11px; line-height:1.55; margin:0; max-width:790px; }
        .alpaca-login { display:flex; align-items:flex-end; gap:10px; margin-top:17px; }
        .alpaca-login label { display:grid; gap:6px; color:#91a4bd; font-size:10px; }
        .alpaca-login input { width:min(360px,70vw); padding:10px; border:1px solid #2a4057; border-radius:7px; color:#edf3ff; background:#09121f; }
        .alpaca-state { color:#91a4bd; font-size:11px; padding:15px 0; }
        .alpaca-status-row { display:flex; justify-content:space-between; align-items:center; gap:12px; margin:18px 0 12px; }
        .bot-state { display:flex; align-items:center; gap:8px; color:#e4c78c; font-size:10px; font-weight:800; letter-spacing:.7px; }
        .bot-state.running { color:#72dfc4; }
        .start-bot,.pause-bot,.alpaca-logout { border-radius:7px; padding:9px 12px; font-size:10px; font-weight:700; }
        .start-bot { color:#08221e; border:1px solid #4ac6a0; background:#5ce0ad; }
        .pause-bot { color:#ffd0d0; border:1px solid #754950; background:#39262e; }
        .alpaca-logout { color:#b7c8db; border:1px solid #2b4359; background:#122133; }
        .start-bot:disabled,.pause-bot:disabled { opacity:.5; cursor:not-allowed; }
        .alpaca-metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; }
        .alpaca-metrics > div { min-width:0; padding:11px; border:1px solid #24374c; border-radius:8px; background:#0b1522; }
        .alpaca-metrics small,.alpaca-metrics strong { display:block; }
        .alpaca-metrics small { color:#7e91ad; font-size:8px; letter-spacing:.8px; }
        .alpaca-metrics strong { margin-top:7px; color:#edf3ff; font-size:13px; overflow-wrap:anywhere; }
        .alpaca-warning { margin-top:12px; padding:10px; border:1px solid #70582e; border-radius:7px; background:#342b1c55; color:#e4c78c; font-size:10px; line-height:1.5; }
        .alpaca-positions,.alpaca-events { margin-top:17px; }
        .alpaca-positions h4,.alpaca-events h4 { margin:0 0 9px; font-size:12px; }
        .alpaca-position { display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px; padding:10px 0; border-top:1px solid #203247; color:#9aadc4; font-size:10px; }
        .alpaca-position strong { color:#e5edf7; }
        .alpaca-events > small { display:block; color:#7e91ad; font-size:9px; margin-bottom:8px; }
        .alpaca-event { display:grid; grid-template-columns:68px 1fr; gap:8px; padding:7px 0; border-top:1px solid #203247; font-size:9px; line-height:1.45; }
        .alpaca-event span { color:#7387a1; }
        .alpaca-event strong { color:#b8c8db; font-weight:500; }
        .alpaca-disclaimer { max-width:none; margin-top:12px; color:#72869f; font-size:9px; }
        @media(max-width:650px) {
          .alpaca-panel { padding:15px; }
          .alpaca-login,.alpaca-status-row { align-items:stretch; flex-direction:column; }
          .alpaca-login input { width:100%; }
          .alpaca-metrics { grid-template-columns:1fr 1fr; }
          .alpaca-position { grid-template-columns:1fr; }
          .alpaca-heading { flex-direction:column; }
        }
      `}</style>
    </section>
  );
}
