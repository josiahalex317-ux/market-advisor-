"use client";

import { useEffect, useState } from "react";
import {
  ALPACA_STOCK_SYMBOLS,
  COINBASE_PRODUCTS,
  MARKET_PRODUCTS,
  parseVestKline,
} from "../lib/market-data";
import {
  inferTickSide,
  summarizeFlow,
  type FlowEvent,
  type FlowSide,
  type FlowSummary,
} from "../lib/market-flow";

const FLOW_WINDOW_MS = 5 * 60 * 1000;
const BUY_WATCH_MIN_NOTIONAL = 10_000;
const BUY_WATCH_MIN_PRESSURE = 15;
const CANDLE_INTERVAL = "1m";
const UNAVAILABLE_MARKETS = ["MNQ", "NQ"] as const;

type Provider = "Vest" | "Coinbase" | "Alpaca IEX" | "CME";
type FeedState = "connecting" | "live" | "reconnecting" | "unavailable";
type MarketDefinition = {
  market: string;
  provider: Provider;
  method: string;
  available: boolean;
};
type MarketFlow = MarketDefinition & FlowSummary & {
  lastPrice: number | null;
  updatedAt: number | null;
};

const MARKET_DEFINITIONS: MarketDefinition[] = [
  ...MARKET_PRODUCTS.map((market) => ({
    market,
    provider: "Vest" as const,
    method: "1m candle price/volume proxy",
    available: true,
  })),
  ...COINBASE_PRODUCTS.map((market) => ({
    market,
    provider: "Coinbase" as const,
    method: "Exchange-reported trade side",
    available: true,
  })),
  ...ALPACA_STOCK_SYMBOLS.map((market) => ({
    market,
    provider: "Alpaca IEX" as const,
    method: "IEX tick-rule estimate",
    available: true,
  })),
  ...UNAVAILABLE_MARKETS.map((market) => ({
    market,
    provider: "CME" as const,
    method: "CME feed not connected",
    available: false,
  })),
];

const INITIAL_FEED_STATES: Record<Exclude<Provider, "CME">, FeedState> = {
  Vest: "connecting",
  Coinbase: "connecting",
  "Alpaca IEX": "connecting",
};

function emptySummary(): FlowSummary {
  return {
    buyNotional: 0,
    sellNotional: 0,
    totalNotional: 0,
    pressurePercent: null,
    tradeCount: 0,
  };
}

function formatMoney(value: number) {
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
}

function formatPrice(value: number | null) {
  return value === null
    ? "—"
    : value.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

function formatClock(value: number | null) {
  return value === null ? "—" : new Date(value).toLocaleTimeString();
}

function pressureLabel(summary: FlowSummary) {
  if (summary.pressurePercent === null) return "Collecting";
  if (summary.pressurePercent >= BUY_WATCH_MIN_PRESSURE) return "Buy pressure";
  if (summary.pressurePercent <= -BUY_WATCH_MIN_PRESSURE) return "Sell pressure";
  return "Balanced";
}

export default function MarketFlowPanel() {
  const [markets, setMarkets] = useState<MarketFlow[]>(() =>
    MARKET_DEFINITIONS.map((definition) => ({
      ...definition,
      ...emptySummary(),
      lastPrice: null,
      updatedAt: null,
    }))
  );
  const [feedStates, setFeedStates] =
    useState<Record<Exclude<Provider, "CME">, FeedState>>(INITIAL_FEED_STATES);

  useEffect(() => {
    let active = true;
    let coinbaseSocket: WebSocket | null = null;
    let vestSocket: WebSocket | null = null;
    let stockStream: EventSource | null = null;
    let coinbaseReconnect: number | null = null;
    let vestReconnect: number | null = null;
    let coinbaseAttempts = 0;
    let vestAttempts = 0;
    const flowEvents = new Map<string, FlowEvent[]>();
    const latestPrices = new Map<string, number>();
    const lastSides = new Map<string, FlowSide>();
    const lastVestBars = new Map<string, { time: number; volume: number }>();

    const setFeedState = (
      provider: Exclude<Provider, "CME">,
      state: FeedState
    ) => {
      if (active) {
        setFeedStates((current) => ({ ...current, [provider]: state }));
      }
    };

    const record = (
      market: string,
      side: FlowSide,
      price: number,
      size: number,
      at = Date.now()
    ) => {
      if (
        !Number.isFinite(price) ||
        price <= 0 ||
        !Number.isFinite(size) ||
        size <= 0 ||
        !Number.isFinite(at)
      ) {
        return;
      }
      const events = flowEvents.get(market) ?? [];
      const eventAt = Math.floor(at / 1000) * 1000;
      const existingEvent = events.find(
        (event) => event.at === eventAt && event.side === side
      );
      if (existingEvent) existingEvent.notional += price * size;
      else events.push({ at: eventAt, side, notional: price * size });
      flowEvents.set(market, events);
      latestPrices.set(market, price);
      lastSides.set(market, side);
    };

    const scheduleReconnect = (
      provider: "Coinbase" | "Vest"
    ) => {
      const isCoinbase = provider === "Coinbase";
      const timer = isCoinbase ? coinbaseReconnect : vestReconnect;
      if (!active || timer !== null) return;
      const attempts = isCoinbase ? coinbaseAttempts++ : vestAttempts++;
      const delay = Math.min(1000 * 2 ** attempts, 30_000);
      const timeout = window.setTimeout(() => {
        if (isCoinbase) {
          coinbaseReconnect = null;
          connectCoinbase();
        } else {
          vestReconnect = null;
          connectVest();
        }
      }, delay);
      if (isCoinbase) coinbaseReconnect = timeout;
      else vestReconnect = timeout;
    };

    function connectCoinbase() {
      if (!active) return;
      setFeedState("Coinbase", "connecting");
      try {
        coinbaseSocket = new WebSocket("wss://ws-feed.exchange.coinbase.com");
      } catch {
        setFeedState("Coinbase", "reconnecting");
        scheduleReconnect("Coinbase");
        return;
      }
      const connection = coinbaseSocket;
      connection.onopen = () => {
        if (!active) return;
        coinbaseAttempts = 0;
        connection.send(JSON.stringify({
          type: "subscribe",
          product_ids: COINBASE_PRODUCTS,
          channels: ["ticker"],
        }));
      };
      connection.onmessage = (event) => {
        if (!active) return;
        let frame: unknown;
        try {
          frame = JSON.parse(String(event.data));
        } catch {
          console.warn("Ignoring malformed Coinbase market-flow frame.");
          return;
        }
        if (!frame || typeof frame !== "object" || Array.isArray(frame)) return;
        const ticker = frame as Record<string, unknown>;
        if (
          ticker.type !== "ticker" ||
          typeof ticker.product_id !== "string" ||
          !COINBASE_PRODUCTS.includes(ticker.product_id as (typeof COINBASE_PRODUCTS)[number]) ||
          (ticker.side !== "buy" && ticker.side !== "sell")
        ) {
          return;
        }
        setFeedState("Coinbase", "live");
        const price = Number(ticker.price);
        const size = Number(ticker.last_size);
        const timestamp = typeof ticker.time === "string"
          ? Date.parse(ticker.time)
          : NaN;
        if (!Number.isFinite(timestamp)) return;
        record(ticker.product_id, ticker.side, price, size, timestamp);
      };
      connection.onerror = () => setFeedState("Coinbase", "reconnecting");
      connection.onclose = () => {
        setFeedState("Coinbase", "reconnecting");
        scheduleReconnect("Coinbase");
      };
    }

    function connectVest() {
      if (!active) return;
      setFeedState("Vest", "connecting");
      try {
        vestSocket = new WebSocket("wss://ws.hz.vestmarkets.com/ws");
      } catch {
        setFeedState("Vest", "reconnecting");
        scheduleReconnect("Vest");
        return;
      }
      const connection = vestSocket;
      connection.onopen = () => {
        if (!active) return;
        vestAttempts = 0;
        connection.send(JSON.stringify({
          method: "SUBSCRIBE",
          params: MARKET_PRODUCTS.map((market) => `${market}@kline_${CANDLE_INTERVAL}`),
          id: Date.now(),
        }));
      };
      connection.onmessage = (event) => {
        if (!active) return;
        let frame: unknown;
        try {
          frame = JSON.parse(String(event.data));
        } catch {
          console.warn("Ignoring malformed Vest market-flow frame.");
          return;
        }
        if (!frame || typeof frame !== "object" || Array.isArray(frame)) return;
        const message = frame as Record<string, unknown>;
        if (Array.isArray(message.subscription_outcomes)) {
          const outcomes = message.subscription_outcomes as Array<Record<string, unknown>>;
          if (outcomes.some((outcome) => outcome.status === "registered")) {
            setFeedState("Vest", "live");
          }
        }
        if (typeof message.channel !== "string") return;
        const market = MARKET_PRODUCTS.find(
          (product) => message.channel === `${product}@kline_${CANDLE_INTERVAL}`
        );
        if (!market || !message.data || typeof message.data !== "object") return;
        const current = (message.data as Record<string, unknown>).current;
        const candle = parseVestKline(current);
        if (!candle) return;

        const previousBar = lastVestBars.get(market);
        const newBar = previousBar?.time !== candle.time;
        const volumeDelta = newBar
          ? candle.volume
          : Math.max(0, candle.volume - (previousBar?.volume ?? 0));
        lastVestBars.set(market, { time: candle.time, volume: candle.volume });
        const previousPrice = latestPrices.get(market) ?? null;
        let side = inferTickSide(
          previousPrice,
          candle.close,
          lastSides.get(market) ?? null
        );
        if (side === null && candle.close !== candle.open) {
          side = candle.close > candle.open ? "buy" : "sell";
        }
        if (side !== null && volumeDelta > 0) {
          record(market, side, candle.close, volumeDelta);
        } else {
          latestPrices.set(market, candle.close);
        }
        setFeedState("Vest", "live");
      };
      connection.onerror = () => setFeedState("Vest", "reconnecting");
      connection.onclose = () => {
        setFeedState("Vest", "reconnecting");
        scheduleReconnect("Vest");
      };
    }

    function connectStocks() {
      if (!active) return;
      try {
        stockStream = new EventSource(
          `/api/market/alpaca-stream?symbols=${encodeURIComponent(ALPACA_STOCK_SYMBOLS.join(","))}`
        );
      } catch {
        setFeedState("Alpaca IEX", "unavailable");
        return;
      }
      stockStream.onmessage = (event) => {
        if (!active) return;
        let frame: unknown;
        try {
          frame = JSON.parse(event.data);
        } catch {
          console.warn("Ignoring malformed Alpaca market-flow event.");
          return;
        }
        if (!frame || typeof frame !== "object" || Array.isArray(frame)) return;
        const message = frame as Record<string, unknown>;
        if (message.kind === "status") {
          setFeedState(
            "Alpaca IEX",
            typeof message.message === "string" &&
              message.message.includes("live trades connected")
              ? "live"
              : "connecting"
          );
          return;
        }
        if (message.kind === "error") {
          setFeedState("Alpaca IEX", "reconnecting");
          return;
        }
        if (
          message.kind !== "trade" ||
          typeof message.symbol !== "string" ||
          typeof message.price !== "number" ||
          typeof message.size !== "number"
        ) {
          return;
        }
        const previousPrice = latestPrices.get(message.symbol) ?? null;
        const side = inferTickSide(
          previousPrice,
          message.price,
          lastSides.get(message.symbol) ?? null
        );
        latestPrices.set(message.symbol, message.price);
        if (side === null) return;
        const timestamp = typeof message.time === "string"
          ? Date.parse(message.time)
          : NaN;
        if (Number.isFinite(timestamp)) {
          record(message.symbol, side, message.price, message.size, timestamp);
        }
      };
      stockStream.onerror = () => setFeedState("Alpaca IEX", "reconnecting");
    }

    connectCoinbase();
    connectVest();
    connectStocks();

    const refresh = window.setInterval(() => {
      if (!active) return;
      const now = Date.now();
      const nextMarkets = MARKET_DEFINITIONS.map((definition) => {
        const events = flowEvents.get(definition.market) ?? [];
        const summary = summarizeFlow(events, now, FLOW_WINDOW_MS);
        const retainedEvents = events.filter((item) => item.at >= now - FLOW_WINDOW_MS);
        flowEvents.set(definition.market, retainedEvents);
        return {
          ...definition,
          ...summary,
          lastPrice: latestPrices.get(definition.market) ?? null,
          updatedAt: retainedEvents.length
            ? retainedEvents[retainedEvents.length - 1].at
            : null,
        };
      });
      setMarkets(nextMarkets);
    }, 1000);

    return () => {
      active = false;
      window.clearInterval(refresh);
      if (coinbaseReconnect !== null) window.clearTimeout(coinbaseReconnect);
      if (vestReconnect !== null) window.clearTimeout(vestReconnect);
      coinbaseSocket?.close();
      vestSocket?.close();
      stockStream?.close();
    };
  }, []);

  const buyWatchlist = markets
    .filter((market) =>
      market.available &&
      market.totalNotional >= BUY_WATCH_MIN_NOTIONAL &&
      market.pressurePercent !== null &&
      market.pressurePercent >= BUY_WATCH_MIN_PRESSURE
    )
    .sort((left, right) =>
      (right.pressurePercent ?? 0) - (left.pressurePercent ?? 0)
    )
    .slice(0, 3);

  const sellWatchlist = markets
    .filter((market) =>
      market.available &&
      market.totalNotional >= BUY_WATCH_MIN_NOTIONAL &&
      market.pressurePercent !== null &&
      market.pressurePercent <= -BUY_WATCH_MIN_PRESSURE
    )
    .sort((left, right) =>
      (left.pressurePercent ?? 0) - (right.pressurePercent ?? 0)
    )
    .slice(0, 3);

  return (
    <section className="market-flow-panel panel" aria-label="Live market flow">
      <div className="flow-heading">
        <div>
          <div className="eyebrow">BANK FLOW · PUBLIC MARKET PRESSURE</div>
          <h3>Live buy / sell flow · all listed markets</h3>
          <p>
            Five-minute estimated buy/sell notional pressure. Public feeds do not identify
            banks or individual participants; methods and coverage vary by venue.
          </p>
        </div>
        <div className="flow-feed-status" aria-label="Market feed connection states">
          {(Object.entries(feedStates) as Array<[Exclude<Provider, "CME">, FeedState]>)
            .map(([provider, state]) => (
              <span className={`feed-state ${state}`} key={provider}>
                <i /> {provider} · {state}
              </span>
            ))}
        </div>
      </div>

      <div className="flow-watchlists">
        <article className="flow-watch buy">
          <small>BUY-PRESSURE WATCHLIST · NOT AN ENTRY SIGNAL</small>
          {buyWatchlist.length ? buyWatchlist.map((market) => (
            <div key={market.market}>
              <strong>{market.market}</strong>
              <span>+{market.pressurePercent?.toFixed(0)}% · {formatMoney(market.totalNotional)}</span>
            </div>
          )) : (
            <p>
              No market currently has at least {BUY_WATCH_MIN_NOTIONAL.toLocaleString()} USD
              five-minute flow and {BUY_WATCH_MIN_PRESSURE}% net buy pressure.
            </p>
          )}
        </article>
        <article className="flow-watch sell">
          <small>SELL-PRESSURE WATCHLIST</small>
          {sellWatchlist.length ? sellWatchlist.map((market) => (
            <div key={market.market}>
              <strong>{market.market}</strong>
              <span>{market.pressurePercent?.toFixed(0)}% · {formatMoney(market.totalNotional)}</span>
            </div>
          )) : <p>No market currently meets the sell-pressure watch threshold.</p>}
        </article>
      </div>

      <div className="flow-table-wrap">
        <table className="flow-table">
          <thead>
            <tr>
              <th>Market</th>
              <th>5m pressure</th>
              <th>Buy notional</th>
              <th>Sell notional</th>
              <th>Price</th>
              <th>Feed / method</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {markets.map((market) => {
              const label = pressureLabel(market);
              const state = market.provider === "CME"
                ? "unavailable"
                : feedStates[market.provider];
              return (
                <tr key={market.market}>
                  <td><strong>{market.market}</strong></td>
                  <td>
                    <span className={`pressure-badge ${market.pressurePercent === null ? "neutral" : market.pressurePercent > 0 ? "buy" : market.pressurePercent < 0 ? "sell" : "neutral"}`}>
                      {market.pressurePercent === null
                        ? label
                        : `${label} · ${market.pressurePercent > 0 ? "+" : ""}${market.pressurePercent.toFixed(0)}%`}
                    </span>
                  </td>
                  <td>{formatMoney(market.buyNotional)}</td>
                  <td>{formatMoney(market.sellNotional)}</td>
                  <td>{formatPrice(market.lastPrice)}</td>
                  <td>{market.provider} · {market.method}</td>
                  <td>{market.available ? state === "live" ? formatClock(market.updatedAt) : state : "No feed"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="flow-disclaimer">
        Coinbase uses its reported last-trade side. Vest estimates pressure from
        one-minute candle price and volume changes. Alpaca uses a tick-rule
        estimate on IEX trades only, not the full consolidated stock market.
        MNQ/NQ are listed but have no connected CME feed. This is a market-flow
        watchlist, not proof of bank activity or a guaranteed buy/sell call.
      </p>

      <style jsx>{`
        .market-flow-panel { margin:14px 0; padding:16px; }
        .flow-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:14px; flex-wrap:wrap; }
        .flow-heading h3 { margin:5px 0 6px; color:#edf3ff; font-size:17px; }
        .flow-heading p { max-width:790px; margin:0; color:#91a4bd; font-size:10px; line-height:1.55; }
        .flow-feed-status { display:flex; flex-wrap:wrap; gap:6px; }
        .feed-state { display:flex; align-items:center; gap:5px; border:1px solid #26394d; border-radius:999px; padding:5px 8px; color:#91a4bd; font-size:8px; text-transform:capitalize; }
        .feed-state i { width:6px; height:6px; border-radius:50%; background:#8795a8; }
        .feed-state.live i { background:#35c99a; }
        .feed-state.reconnecting i { background:#e6b85c; }
        .feed-state.unavailable i { background:#ef6b78; }
        .flow-watchlists { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; margin:12px 0; }
        .flow-watch { min-width:0; padding:10px; border:1px solid #26394d; border-radius:7px; background:#0d1724; }
        .flow-watch > small { color:#91a4bd; font-size:8px; letter-spacing:.5px; }
        .flow-watch > div { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:7px; color:#dce8f7; font-size:10px; }
        .flow-watch.buy > div strong { color:#35c99a; }
        .flow-watch.sell > div strong { color:#ef6b78; }
        .flow-watch span { color:#aab9cc; text-align:right; }
        .flow-watch p { margin:7px 0 0; color:#8295ad; font-size:9px; line-height:1.5; }
        .flow-table-wrap { overflow:auto; border:1px solid #26394d; border-radius:7px; }
        .flow-table { width:100%; min-width:860px; border-collapse:collapse; text-align:left; }
        .flow-table th { padding:8px; background:#101c2b; color:#8295ad; font-size:8px; font-weight:600; letter-spacing:.4px; white-space:nowrap; }
        .flow-table td { padding:8px; border-top:1px solid #1e2e41; color:#aab9cc; font-size:9px; white-space:nowrap; }
        .flow-table td:first-child { color:#e6edf7; }
        .pressure-badge { display:inline-block; border-radius:999px; padding:4px 7px; font-size:8px; }
        .pressure-badge.buy { background:#12352e; color:#69ddb5; }
        .pressure-badge.sell { background:#381f29; color:#f09aa2; }
        .pressure-badge.neutral { background:#1b2a3a; color:#aab9cc; }
        .flow-disclaimer { margin:9px 0 0; color:#71849e; font-size:8px; line-height:1.55; }
        @media(max-width:620px) { .flow-watchlists { grid-template-columns:1fr; } }
      `}</style>
    </section>
  );
}
