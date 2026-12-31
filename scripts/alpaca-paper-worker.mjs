import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import nextEnv from "@next/env";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const PAPER_TRADING_API = "https://paper-api.alpaca.markets";
const PRODUCTS = [
  "BTC-USD",
  "ETH-USD",
  "SOL-USD",
  "XRP-USD",
  "LTC-USD",
  "DOGE-USD",
  "ADA-USD",
  "AVAX-USD",
  "LINK-USD",
];
const INTERVAL_MS = 60_000;
const MAX_ORDER_NOTIONAL = 5_000;
const DAILY_LOSS_LIMIT = 25;
const MAX_OPEN_POSITIONS = 3;
const STATE_PATH = process.env.PAPER_BOT_STATE_PATH;
const WORKER_SECRET = process.env.PAPER_BOT_WORKER_SECRET;
const MARKET_DATA_URL = process.env.PAPER_BOT_MARKET_DATA_URL;
const PORT = Number(process.env.PAPER_BOT_PORT || 8787);
const API_KEY = process.env.APCA_API_KEY_ID;
const API_SECRET = process.env.APCA_API_SECRET_KEY;
const OPEN_ORDER_STATUSES = new Set([
  "accepted",
  "accepted_for_bidding",
  "new",
  "partially_filled",
  "pending_cancel",
  "pending_new",
  "pending_replace",
  "replaced",
  "stopped",
  "suspended",
]);

function assertConfiguration() {
  const missing = [];
  if (!STATE_PATH) missing.push("PAPER_BOT_STATE_PATH");
  if (STATE_PATH && !isAbsolute(STATE_PATH)) {
    missing.push("PAPER_BOT_STATE_PATH must be an absolute path on persistent storage");
  }
  if (!WORKER_SECRET || WORKER_SECRET.length < 32) {
    missing.push("PAPER_BOT_WORKER_SECRET (at least 32 characters)");
  }
  if (!MARKET_DATA_URL) missing.push("PAPER_BOT_MARKET_DATA_URL");
  if (!API_KEY) missing.push("APCA_API_KEY_ID");
  if (!API_SECRET) missing.push("APCA_API_SECRET_KEY");
  if (missing.length) {
    throw new Error(`Missing worker configuration: ${missing.join(", ")}`);
  }

  const marketDataUrl = new URL(MARKET_DATA_URL);
  if (
    marketDataUrl.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(marketDataUrl.hostname)
  ) {
    throw new Error("PAPER_BOT_MARKET_DATA_URL must use HTTPS.");
  }
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error("PAPER_BOT_PORT must be a valid TCP port.");
  }
}

function defaultState() {
  return {
    version: 1,
    enabled: false,
    lastCycleAt: null,
    lastError: null,
    lossDay: null,
    equityAtDayStart: null,
    processedSignals: [],
    trades: {},
    events: [
      {
        at: new Date().toISOString(),
        kind: "warning",
        message:
          "Worker state initialized disabled; existing account positions are not automatically managed.",
      },
    ],
  };
}

async function loadState() {
  try {
    const saved = JSON.parse(await readFile(STATE_PATH, "utf8"));
    if (
      saved?.version !== 1 ||
      typeof saved.enabled !== "boolean" ||
      !Array.isArray(saved.processedSignals) ||
      !saved.trades ||
      typeof saved.trades !== "object" ||
      Array.isArray(saved.trades) ||
      !Array.isArray(saved.events)
    ) {
      throw new Error("Paper bot state file has an invalid shape.");
    }
    return saved;
  } catch (error) {
    if (error?.code === "ENOENT") return defaultState();
    throw error;
  }
}

let state = null;
let cyclePromise = null;

async function saveState() {
  const directory = dirname(resolve(STATE_PATH));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporaryPath = `${STATE_PATH}.${process.pid}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(state, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  await rename(temporaryPath, STATE_PATH);
}

function authHeaders() {
  return {
    "APCA-API-KEY-ID": API_KEY,
    "APCA-API-SECRET-KEY": API_SECRET,
  };
}

async function alpaca(path, options = {}) {
  const response = await fetch(`${PAPER_TRADING_API}${path}`, {
    ...options,
    headers: {
      ...authHeaders(),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Alpaca returned non-JSON data (${response.status}).`);
  }
  if (!response.ok) {
    const message = typeof data?.message === "string"
      ? data.message
      : `Alpaca request failed (${response.status}).`;
    throw new Error(message);
  }
  return data;
}

async function loadAccountSnapshot() {
  const [account, positions, orders] = await Promise.all([
    alpaca("/v2/account"),
    alpaca("/v2/positions"),
    alpaca("/v2/orders?status=all&limit=500&direction=desc&nested=true"),
  ]);
  if (!Array.isArray(positions) || !Array.isArray(orders)) {
    throw new Error("Alpaca returned an invalid positions or orders response.");
  }
  return { account, positions, orders };
}

function addEvent(message, kind = "info") {
  state.events.unshift({
    at: new Date().toISOString(),
    kind,
    message,
  });
  state.events = state.events.slice(0, 40);
}

function accountSummary(account, positions) {
  return {
    mode: "paper",
    accountStatus: account.status,
    currency: account.currency || "USD",
    equity: Number(account.equity),
    buyingPower: Number(account.non_marginable_buying_power ?? account.buying_power),
    openPositions: positions.map((position) => ({
      symbol: position.symbol,
      side: position.side,
      qty: position.qty,
      entryPrice: position.avg_entry_price,
      currentPrice: position.current_price,
      marketValue: position.market_value,
      unrealizedPnl: position.unrealized_pl,
    })),
    enabled: state.enabled,
    maxOrderNotional: MAX_ORDER_NOTIONAL,
    dailyLossLimit: DAILY_LOSS_LIMIT,
    maxOpenPositions: MAX_OPEN_POSITIONS,
    managedTrades: Object.values(state.trades).map((trade) => ({
      symbol: trade.symbol,
      strategy: trade.strategy,
      status: trade.status,
      stopLoss: trade.stopLoss,
      targetPrice: trade.targetPrice,
      error: trade.error || null,
    })),
    lossLocked: state.lossDay === new Date().toISOString().slice(0, 10) &&
      Number.isFinite(state.equityAtDayStart) &&
      state.equityAtDayStart - Number(account.equity) >= DAILY_LOSS_LIMIT,
    lastCycleAt: state.lastCycleAt,
    lastError: state.lastError,
    events: state.events,
  };
}

function clientOrderId(kind, symbol, strategy, signalTime) {
  return `ma-${kind}-${symbol.replace("/", "")}-${strategy}-${signalTime}`;
}

function orderByClientId(orders, id) {
  return orders.find((order) => order.client_order_id === id);
}

async function submitPaperOrder(body) {
  if (!body || body.type !== "market" || !body.symbol || !body.side) {
    throw new Error("Rejected unsupported paper order shape.");
  }
  return alpaca("/v2/orders", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

async function loadScan(product) {
  const url = new URL("/api/scan", MARKET_DATA_URL);
  url.searchParams.set("product", product);
  url.searchParams.set("granularity", "60");
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error || `Market scanner failed (${response.status}).`);
  }
  return data;
}

function usableScan(scan) {
  const latestClosed = scan?.paperTrading?.latestClosedCandleTime;
  const nowSeconds = Math.floor(Date.now() / 1000);
  return (
    scan?.stale === false &&
    Number(scan.missingCandleCount) === 0 &&
    typeof latestClosed === "number" &&
    latestClosed + 60 <= nowSeconds &&
    nowSeconds - latestClosed <= 120 &&
    Array.isArray(scan.paperTrading?.strategySignals)
  );
}

function validSignal(signal) {
  return (
    signal &&
    ["liquidity-retest", "ema-pullback", "rsi-reversal"].includes(signal.strategy) &&
    (signal.direction === "LONG" || signal.direction === "SHORT") &&
    Number.isInteger(signal.signalCandleTime) &&
    Number.isFinite(signal.referencePrice) &&
    Number.isFinite(signal.stopLoss) &&
    Number.isFinite(signal.targetPrice) &&
    signal.referencePrice > 0 &&
    signal.stopLoss > 0 &&
    signal.targetPrice > 0 &&
    signal.stopLoss < signal.referencePrice &&
    signal.targetPrice > signal.referencePrice
  );
}

function signalKey(symbol, signal) {
  return `${symbol}:${signal.strategy}:${signal.direction}:${signal.signalCandleTime}`;
}

async function recordOrderStatus(trade, orders, positions) {
  const entryOrder = orderByClientId(orders, trade.entryClientOrderId);
  const position = positions.find((item) => item.symbol === trade.symbol);

  if (trade.status === "entry_pending") {
    if (!entryOrder) {
      trade.status = "reconciliation_required";
      trade.error = "Entry submission could not be reconciled; no retry was sent.";
      addEvent(`${trade.symbol}: entry order status is unknown; automatic entries paused for this market.`, "error");
      return;
    }
    if (entryOrder.status === "filled" && position) {
      trade.status = "open";
      trade.entryPrice = Number(entryOrder.filled_avg_price || position.avg_entry_price);
      trade.qty = String(position.qty_available || position.qty);
      addEvent(`${trade.symbol}: paper entry filled at ${trade.entryPrice}.`);
    } else if (["rejected", "canceled", "expired"].includes(entryOrder.status)) {
      delete state.trades[trade.symbol];
      addEvent(`${trade.symbol}: paper entry ${entryOrder.status}.`, "warning");
      return;
    } else if (!OPEN_ORDER_STATUSES.has(entryOrder.status)) {
      trade.status = "reconciliation_required";
      trade.error = `Unexpected entry order status: ${entryOrder.status}`;
      addEvent(`${trade.symbol}: unexpected entry order status ${entryOrder.status}.`, "error");
    }
  }

  if (trade.status === "exit_pending") {
    const exitOrder = orderByClientId(orders, trade.exitClientOrderId);
    if (!exitOrder) {
      trade.status = "reconciliation_required";
      trade.error = "Exit submission could not be reconciled; automatic retries are disabled.";
      addEvent(`${trade.symbol}: exit order status is unknown; inspect the Alpaca paper account.`, "error");
    } else if (exitOrder.status === "filled" && !position) {
      delete state.trades[trade.symbol];
      addEvent(`${trade.symbol}: paper exit filled at ${exitOrder.filled_avg_price || "market"}.`);
    } else if (["rejected", "canceled", "expired"].includes(exitOrder.status)) {
      trade.status = "open";
      trade.exitClientOrderId = null;
      addEvent(`${trade.symbol}: paper exit ${exitOrder.status}; position remains open.`, "warning");
    }
  }

  if (trade.status === "open" && !position) {
    delete state.trades[trade.symbol];
    addEvent(`${trade.symbol}: position is no longer open; removed the worker's exit monitor.`, "warning");
  }
}

async function monitorExits(positions, orders) {
  for (const [symbol, trade] of Object.entries(state.trades)) {
    await recordOrderStatus(trade, orders, positions);
    if (trade.status !== "open") continue;

    const position = positions.find((item) => item.symbol === symbol);
    if (!position) continue;

    const price = Number(position.current_price);
    const stopHit = Number.isFinite(price) && price <= trade.stopLoss;
    const targetHit = Number.isFinite(price) && price >= trade.targetPrice;
    if (!stopHit && !targetHit) continue;

    const qty = String(position.qty_available || position.qty);
    if (!Number.isFinite(Number(qty)) || Number(qty) <= 0) {
      throw new Error(`${symbol} has no sellable quantity for its paper exit.`);
    }

    const id = clientOrderId("exit", symbol, trade.strategy, trade.signalTime);
    if (orderByClientId(orders, id)) {
      trade.status = "exit_pending";
      trade.exitClientOrderId = id;
      await saveState();
      continue;
    }

    trade.status = "exit_pending";
    trade.exitClientOrderId = id;
    trade.exitReason = stopHit ? "stop" : "target";
    await saveState();
    try {
      await submitPaperOrder({
        symbol,
        qty,
        side: "sell",
        type: "market",
        time_in_force: "gtc",
        client_order_id: id,
      });
      addEvent(`${symbol}: paper ${trade.exitReason} crossed; submitted a market close.`);
    } catch (error) {
      trade.status = "open";
      trade.exitClientOrderId = null;
      throw error;
    }
    await saveState();
  }
}

async function maybeEnter(scan, product, account, positions, orders) {
  if (
    !state.enabled ||
    account.status !== "ACTIVE" ||
    account.account_blocked === true ||
    account.trading_blocked === true ||
    account.trade_suspended_by_user === true ||
    !usableScan(scan)
  ) {
    return;
  }

  const symbol = product.replace("-", "/");
  const signals = scan.paperTrading.strategySignals
    .filter(validSignal)
    .filter((signal) => signal.direction === "LONG")
    .sort((left, right) => {
      const priority = {
        "liquidity-retest": 0,
        "ema-pullback": 1,
        "rsi-reversal": 2,
      };
      return priority[left.strategy] - priority[right.strategy];
    });

  for (const signal of signals) {
    const key = signalKey(symbol, signal);
    if (
      state.processedSignals.includes(key) ||
      state.trades[symbol] ||
      positions.some((position) => position.symbol === symbol) ||
      orders.some(
        (order) =>
          order.symbol === symbol && OPEN_ORDER_STATUSES.has(order.status)
      )
    ) {
      continue;
    }

    const pendingEntries = Object.values(state.trades).filter(
      (trade) => trade.status === "entry_pending"
    ).length;
    if (positions.length + pendingEntries >= MAX_OPEN_POSITIONS) return;
    const currentEquity = Number(account.equity);
    const lossTriggered =
      Number.isFinite(state.equityAtDayStart) &&
      state.equityAtDayStart - currentEquity >= DAILY_LOSS_LIMIT;
    if (lossTriggered) return;

    const buyingPower = Number(
      account.non_marginable_buying_power ?? account.buying_power
    );
    if (!Number.isFinite(buyingPower) || buyingPower <= 0) return;

    const notional = Math.min(MAX_ORDER_NOTIONAL, buyingPower);
    const id = clientOrderId(
      "entry",
      symbol,
      signal.strategy,
      signal.signalCandleTime
    );
    const risk = signal.referencePrice - signal.stopLoss;
    if (risk <= 0 || signal.targetPrice <= signal.referencePrice) continue;

    const trade = {
      status: "entry_pending",
      symbol,
      strategy: signal.strategy,
      direction: "LONG",
      signalTime: signal.signalCandleTime,
      referencePrice: signal.referencePrice,
      stopLoss: signal.stopLoss,
      targetPrice: signal.targetPrice,
      notional,
      entryClientOrderId: id,
      exitClientOrderId: null,
      createdAt: new Date().toISOString(),
    };

    state.processedSignals.push(key);
    state.processedSignals = state.processedSignals.slice(-1000);
    state.trades[symbol] = trade;
    await saveState();

    try {
      const order = await submitPaperOrder({
        symbol,
        notional: notional.toFixed(2),
        side: "buy",
        type: "market",
        time_in_force: "gtc",
        client_order_id: id,
      });
      trade.orderId = order.id;
      addEvent(`${symbol}: submitted ${signal.strategy} paper buy for $${notional.toFixed(2)}.`);
    } catch (error) {
      trade.status = "reconciliation_required";
      trade.error = error instanceof Error ? error.message : "Paper entry failed.";
      addEvent(`${symbol}: paper entry failed; no automatic retry will be sent.`, "error");
      throw error;
    } finally {
      await saveState();
    }
    return;
  }
}

async function runCycle() {
  if (cyclePromise) return cyclePromise;
  cyclePromise = (async () => {
    try {
      const { account, positions, orders } = await loadAccountSnapshot();
      const today = new Date().toISOString().slice(0, 10);
      if (state.lossDay !== today || !Number.isFinite(state.equityAtDayStart)) {
        state.lossDay = today;
        state.equityAtDayStart = Number(account.equity);
      }

      await monitorExits(positions, orders);
      if (state.enabled) {
        for (const product of PRODUCTS) {
          const pendingEntries = Object.values(state.trades).filter(
            (trade) => trade.status === "entry_pending"
          ).length;
          if (positions.length + pendingEntries >= MAX_OPEN_POSITIONS) break;
          const scan = await loadScan(product);
          await maybeEnter(scan, product, account, positions, orders);
        }
      }
      state.lastError = null;
      state.lastCycleAt = new Date().toISOString();
      await saveState();
    } catch (error) {
      state.lastError =
        error instanceof Error ? error.message : "Unexpected paper-worker error.";
      state.lastCycleAt = new Date().toISOString();
      addEvent(state.lastError, "error");
      await saveState();
      console.error("Alpaca paper-worker cycle failed:", state.lastError);
    }
  })().finally(() => {
    cyclePromise = null;
  });
  return cyclePromise;
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left || "");
  const rightBuffer = Buffer.from(right || "");
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

async function readJson(request) {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 10_000) throw new Error("Request body is too large.");
  }
  return text ? JSON.parse(text) : {};
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

async function handleControl(request, response) {
  const authorization = request.headers.authorization || "";
  if (!safeEqual(authorization, `Bearer ${WORKER_SECRET}`)) {
    sendJson(response, 401, { error: "Unauthorized." });
    return;
  }

  if (request.method === "GET") {
    try {
      const { account, positions } = await loadAccountSnapshot();
      sendJson(response, 200, accountSummary(account, positions));
    } catch (error) {
      sendJson(response, 502, {
        error: error instanceof Error ? error.message : "Alpaca status unavailable.",
      });
    }
    return;
  }

  if (request.method === "POST") {
    try {
      const body = await readJson(request);
      if (typeof body.enabled !== "boolean") {
        sendJson(response, 400, { error: "enabled must be a boolean." });
        return;
      }
      state.enabled = body.enabled;
      addEvent(
        body.enabled
          ? "Automatic paper entries enabled; open positions remain monitored."
          : "New paper entries paused; open positions remain monitored."
      );
      await saveState();
      void runCycle();
      sendJson(response, 200, { enabled: state.enabled });
    } catch (error) {
      sendJson(response, 400, {
        error: error instanceof Error ? error.message : "Unable to update bot state.",
      });
    }
    return;
  }

  sendJson(response, 405, { error: "Method not allowed." });
}

async function main() {
  assertConfiguration();
  state = await loadState();
  await saveState();

  const server = createServer((request, response) => {
    const url = new URL(request.url || "/", "http://localhost");
    if (url.pathname === "/health" && request.method === "GET") {
      sendJson(response, 200, { ok: true, mode: "paper" });
      return;
    }
    if (url.pathname === "/control") {
      void handleControl(request, response);
      return;
    }
    sendJson(response, 404, { error: "Not found." });
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Alpaca paper worker listening on port ${PORT}; paper endpoint only.`);
  });

  const run = () => void runCycle();
  run();
  const interval = setInterval(run, INTERVAL_MS);
  const shutdown = () => {
    clearInterval(interval);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Worker startup failed.");
    process.exitCode = 1;
  });
}
