
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import MarketChart, { type MarketSnapshot } from "./components/MarketChart";
import LiveMarketCoach from "./components/LiveMarketCoach";
import MarketFlowPanel from "./components/MarketFlowPanel";
import PaperTradingDesk from "./components/PaperTradingDesk";
import TradingLab, { type StrategyId } from "./components/TradingLab";
import EvaluationStrategyPanel from "./components/EvaluationStrategyPanel";
import {
  buildTradingProfile,
  type EmotionTag,
  type JournalTrade,
} from "./lib/trading-profile";
import {
  ALPACA_STOCK_SYMBOLS,
  COINBASE_PRODUCTS,
  isAlpacaStockSymbol,
  isCoinbaseProduct,
  isMarketProduct,
  MARKET_PRODUCTS,
  MARKET_TIMEFRAMES,
  type AlpacaStockSymbol,
  type CoinbaseProduct,
  type MarketTimeframeSeconds,
} from "./lib/market-data";
import type { PaperChartSummary } from "./lib/paper-account";
import {
  DEFAULT_FUNDED_ACCOUNT_PLAN,
  getFundedAccountKey,
  getFundedAccountProgress,
  isFundedAccountPlan,
  type FundedAccountPlan,
} from "./lib/funded-accounts";
import { PAPER_STRATEGIES, type PaperSignal, type PaperSignalStrategy } from "./lib/paper-signals";
import type { LocalAnalysis } from "./lib/local-intelligence";
import { parseCachedNews, type NewsArticle } from "./lib/news-cache";

type Message = {
  role: "user" | "assistant";
  content: string;
  mode?: string;
};

type Setup = {
  direction: "LONG" | "SHORT";
  stage: string;
  explanation: string;
  liquidityLevel?: number;
  structureLevel?: number;
  sweepPrice?: number;
  sweepTime?: number;
  bosTime?: number | null;
  bosType?: "BOS" | "CHoCH" | null;
  fvg?: { low: number; high: number } | null;
  entryZone?: { low: number; high: number } | null;
  stopLoss?: number | null;
  target1?: number | null;
  target2?: number | null;
  retestTime?: number | null;
  invalidation?: number;
  lastPrice?: number;
  fvgTime?: number | null;
  latestEvent?: {
    type: "LIQUIDITY SWEEP" | "BOS" | "CHoCH" | "FVG FORMED" | "FVG RETEST" | "SETUP INVALIDATED";
    time: number;
    price: number;
  } | null;
};

type ScanData = {
  source?: string;
  candleCount?: number;
  lastPrice?: number;
  lastCandleTime?: number;
  retrievedAt?: string;
  stale?: boolean;
  missingCandleCount?: number;
  setups?: Setup[];
  analysis?: LocalAnalysis;
  intelligenceMode?: string;
  paperTrading?: {
    timeframeSeconds: number;
    latestClosedCandleTime: number | null;
    strategySignals: PaperSignal[];
  };
};

const EMPTY_SETUPS: Setup[] = [];
const EMPTY_PAPER_SIGNALS: PaperSignal[] = [];
const UNAVAILABLE_FUTURES = [
  { label: "MNQ · CME feed needed", value: "cme:MNQ" },
  { label: "NQ · CME feed needed", value: "cme:NQ" },
] as const;

const EMOTION_TAGS: EmotionTag[] = ["calm", "fomo", "fear", "revenge", "other"];

const CATEGORIES = [
  "all",
  "markets",
  "crypto",
  "commodities",
  "economy",
  "technology",
  "geopolitics",
];

const fmt = (value?: number | null) =>
  value == null || !Number.isFinite(value)
    ? "Not available"
    : value.toLocaleString("en-US", {
        maximumFractionDigits: 4,
      });

const formatMoney = (value: number) =>
  value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });

function formatTime(value?: number | null) {
  if (value == null || !Number.isFinite(value)) {
    return "Not available";
  }

  return new Date(value * 1000).toLocaleString();
}

function ScannerRefreshStatus({
  nextAt,
  lastCheckedAt,
  intervalSeconds,
}: {
  nextAt: number | null;
  lastCheckedAt: number | null;
  intervalSeconds: number;
}) {
  const [now, setNow] = useState(0);

  useEffect(() => {
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const nextIn = nextAt == null
    ? null
    : Math.max(0, Math.ceil((nextAt - now) / 1000));
  const checkedAgo = lastCheckedAt == null
    ? null
    : Math.max(0, Math.floor((now - lastCheckedAt) / 1000));

  return (
    <span>
      Auto-scan · next in {nextIn == null ? "—" : `${nextIn}s`} · last check{" "}
      {checkedAgo == null ? "not yet" : `${checkedAgo}s ago`} · {intervalSeconds}s
      cadence
    </span>
  );
}

export default function Home() {
  const [chartSource, setChartSource] = useState<"vest" | "coinbase" | "alpaca">("vest");
  const [selectedMarket, setSelectedMarket] = useState("BTC-PERP");
  const [selectedCoinbaseProduct, setSelectedCoinbaseProduct] =
    useState<CoinbaseProduct>("BTC-USD");
  const [selectedStockSymbol, setSelectedStockSymbol] =
    useState<AlpacaStockSymbol>("AAPL");
  const [timeframe, setTimeframe] = useState<MarketTimeframeSeconds>(300);
  const [fundedPlan, setFundedPlan] = useState<FundedAccountPlan>(
    DEFAULT_FUNDED_ACCOUNT_PLAN
  );
  const [fundedPlanLoaded, setFundedPlanLoaded] = useState(false);
  const [enabledStrategies, setEnabledStrategies] = useState<PaperSignalStrategy[]>(
    () => PAPER_STRATEGIES.map((strategy) => strategy.id)
  );

  const [scanData, setScanData] = useState<ScanData | null>(null);
  const [scanError, setScanError] = useState("");
  const [scanLoading, setScanLoading] = useState(true);
  const [externalScanData, setExternalScanData] = useState<ScanData | null>(null);
  const [externalScanError, setExternalScanError] = useState("");
  const [externalScanLoading, setExternalScanLoading] = useState(false);
  const externalScanCacheRef = useRef(new Map<string, ScanData>());
  const [scanCheckedAt, setScanCheckedAt] = useState<number | null>(null);
  const [scanNextAt, setScanNextAt] = useState<number | null>(null);
  const [scanIntervalSeconds, setScanIntervalSeconds] = useState(10);
  const [marketSnapshot, setMarketSnapshot] = useState<MarketSnapshot | null>(null);
  const [paperSummary, setPaperSummary] = useState<PaperChartSummary | null>(null);

  const [news, setNews] = useState<NewsArticle[]>([]);
  const [newsCategory, setNewsCategory] = useState("all");
  const [newsStatus, setNewsStatus] = useState("Loading headlines");
  const [newsRefreshing, setNewsRefreshing] = useState(false);
  const [newsRetry, setNewsRetry] = useState(0);
  const [newsUpdated, setNewsUpdated] = useState("");
  const [newsFetchedCategory, setNewsFetchedCategory] = useState("all");
  const [newsBrief, setNewsBrief] = useState("");
  const [newsBriefStatus, setNewsBriefStatus] = useState("Waiting for headlines");
  const [newsBriefUpdated, setNewsBriefUpdated] = useState("");
  const lastNewsBriefKey = useRef("");

  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content:
        "I'm your market partner. Ask what stands out, what could confirm a setup, or what would invalidate it.",
    },
  ]);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [activeView, setActiveView] = useState("Overview");
  const [activeStrategies, setActiveStrategies] = useState<StrategyId[]>([]);

  const [watchlist, setWatchlist] = useState([
    "BTC-PERP",
    "ETH-PERP",
    "SOL-PERP",
  ]);

  const [newSymbol, setNewSymbol] = useState("");
  const [storageLoaded, setStorageLoaded] = useState(false);

  const [journal, setJournal] = useState<JournalTrade[]>([]);
  const [tradeSymbol, setTradeSymbol] = useState("BTC-PERP");
  const [tradeSide, setTradeSide] = useState<"LONG" | "SHORT">("LONG");
  const [tradeEntry, setTradeEntry] = useState("");
  const [tradeExit, setTradeExit] = useState("");
  const [tradeNotes, setTradeNotes] = useState("");
  const [tradePlanFollowed, setTradePlanFollowed] = useState<
    "" | "followed" | "deviated"
  >("");
  const [tradeEmotion, setTradeEmotion] = useState<"" | EmotionTag>("");

  const timeframeLabel =
    MARKET_TIMEFRAMES.find((item) => item.seconds === timeframe)?.label || "5m";

  const handleMarketUpdate = useCallback((snapshot: MarketSnapshot) => {
    setMarketSnapshot(snapshot);
  }, []);
  const handlePaperSummaryUpdate = useCallback((summary: PaperChartSummary) => {
    setPaperSummary(summary);
  }, []);
  const handleEnabledStrategiesChange = useCallback(
    (strategies: PaperSignalStrategy[]) => setEnabledStrategies(strategies),
    []
  );

  const fundedAccountKey = getFundedAccountKey(fundedPlan);
  const currentPaperSummary = paperSummary?.accountKey === fundedAccountKey
    ? paperSummary
    : null;
  const paperEquity = currentPaperSummary?.equity ?? fundedPlan.startingBalance;
  const paperHighWatermark =
    currentPaperSummary?.highWatermark ?? fundedPlan.startingBalance;
  const accountProgress = getFundedAccountProgress(
    fundedPlan,
    paperEquity,
    paperHighWatermark
  );
  const selectedChartMarket = chartSource === "vest"
    ? selectedMarket
    : chartSource === "coinbase"
      ? selectedCoinbaseProduct
      : selectedStockSymbol;

  function handleChartMarketChange(value: string) {
    if (isMarketProduct(value)) {
      setChartSource("vest");
      setSelectedMarket(value);
    } else if (isCoinbaseProduct(value)) {
      setChartSource("coinbase");
      setSelectedCoinbaseProduct(value);
    } else if (isAlpacaStockSymbol(value)) {
      setChartSource("alpaca");
      setSelectedStockSymbol(value);
    } else {
      console.error("Ignoring unsupported chart market selection:", value);
    }
  }

  useEffect(() => {
    try {
      const savedPlan = localStorage.getItem("ma-funded-account-plan");
      if (savedPlan) {
        const parsed: unknown = JSON.parse(savedPlan);
        if (isFundedAccountPlan(parsed)) {
          setFundedPlan(parsed);
        } else {
          console.warn("Saved funded account plan was invalid and has been ignored.");
        }
      }
    } catch (error) {
      console.error("Could not restore the funded account plan:", error);
    } finally {
      setFundedPlanLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!fundedPlanLoaded) return;
    try {
      localStorage.setItem("ma-funded-account-plan", JSON.stringify(fundedPlan));
    } catch (error) {
      console.error("Could not save the funded account plan:", error);
    }
  }, [fundedPlan, fundedPlanLoaded]);

  const setups = scanData?.setups ?? EMPTY_SETUPS;
  const coachScanData = chartSource === "vest" ? scanData : externalScanData;
  const coachScanError = chartSource === "vest" ? scanError : externalScanError;
  const tradingProfile = buildTradingProfile(journal);
  const longSetup = setups.find((setup) => setup.direction === "LONG");
  const shortSetup = setups.find((setup) => setup.direction === "SHORT");

  const totalPnl = journal.reduce((sum, trade) => sum + trade.pnl, 0);

  const winRate = journal.length
    ? (
        (journal.filter((trade) => trade.pnl > 0).length /
          journal.length) *
        100
      ).toFixed(1)
    : "—";

  // Restore saved data before allowing save effects to run.
  useEffect(() => {
    try {
      const savedWatchlist = localStorage.getItem("ma-watchlist");
      const savedJournal = localStorage.getItem("ma-journal");

      if (savedWatchlist) {
        const parsed: unknown = JSON.parse(savedWatchlist);

        if (
          Array.isArray(parsed) &&
          parsed.every((item) => typeof item === "string")
        ) {
          setWatchlist(parsed);
        }
      }

      if (savedJournal) {
        const parsed: unknown = JSON.parse(savedJournal);

        if (
          Array.isArray(parsed) &&
          parsed.every(
            (item) =>
              item &&
              typeof item.id === "number" &&
              typeof item.symbol === "string" &&
              (item.side === "LONG" || item.side === "SHORT") &&
              typeof item.entry === "number" &&
              typeof item.exit === "number" &&
              typeof item.pnl === "number" &&
              (item.planFollowed === undefined ||
                typeof item.planFollowed === "boolean") &&
              (item.emotion === undefined ||
                EMOTION_TAGS.some((emotion) => emotion === item.emotion))
          )
        ) {
          setJournal(parsed);
        }
      }
    } catch (error) {
      console.error("Could not restore saved dashboard data:", error);
    } finally {
      setStorageLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!storageLoaded) return;

    try {
      localStorage.setItem("ma-watchlist", JSON.stringify(watchlist));
    } catch (error) {
      console.error("Could not save watchlist:", error);
    }
  }, [watchlist, storageLoaded]);

  useEffect(() => {
    if (!storageLoaded) return;

    try {
      localStorage.setItem("ma-journal", JSON.stringify(journal));
    } catch (error) {
      console.error("Could not save journal:", error);
    }
  }, [journal, storageLoaded]);

  // Scanner follows the selected market and chart timeframe.
  useEffect(() => {
    let active = true;
    let timeout: number | null = null;

    async function loadScanner() {
      let nextDelay = 10000;

      try {
        const response = await fetch(
          `/api/scan?product=${encodeURIComponent(
            selectedMarket
          )}&granularity=${timeframe}`,
          { cache: "no-store" }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Scanner unavailable.");
        }

        if (!active) return;

        const scan = data as ScanData;
        setScanData(scan);
        setScanError("");
        setScanLoading(false);

        nextDelay = 10000;
        setScanIntervalSeconds(10);
      } catch (error) {
        if (!active) return;

        setScanError(
          error instanceof Error ? error.message : "Scanner unavailable."
        );
        setScanLoading(false);
        setScanIntervalSeconds(10);
      } finally {
        if (!active) return;

        const checkedAt = Date.now();
        setScanCheckedAt(checkedAt);
        setScanNextAt(checkedAt + nextDelay);
        timeout = window.setTimeout(() => {
          void loadScanner();
        }, nextDelay);
      }
    }

    setScanLoading(true);
    setScanError("");
    setScanData(null);
    setScanCheckedAt(null);
    setScanNextAt(null);
    setScanIntervalSeconds(10);

    void loadScanner();

    return () => {
      active = false;
      if (timeout !== null) window.clearTimeout(timeout);
    };
  }, [selectedMarket, timeframe]);

  useEffect(() => {
    let active = true;
    let timeout: number | null = null;
    const refreshMilliseconds = 30_000;
    const prewarm = chartSource === "vest";
    const provider = chartSource === "vest" ? "coinbase" : chartSource;
    const product = provider === "coinbase"
      ? selectedCoinbaseProduct
      : selectedStockSymbol;
    const cacheKey = `${provider}:${product}:${timeframe}`;
    const cachedData = externalScanCacheRef.current.get(cacheKey) ?? null;

    if (prewarm && cachedData) return;

    async function loadExternalIntelligence() {
      try {
        const response = await fetch(
          `/api/scan?provider=${provider}&product=${encodeURIComponent(product)}&granularity=${timeframe}`,
          { cache: "no-store" }
        );
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || `${product} market intelligence unavailable.`);
        }
        if (!active) return;

        const scan = data as ScanData;
        externalScanCacheRef.current.set(cacheKey, scan);
        if (!prewarm) {
          setExternalScanData(scan);
          setExternalScanError("");
        }
      } catch (error) {
        if (!active || prewarm) return;
        setExternalScanError(error instanceof Error
          ? error.message
          : `${product} market intelligence unavailable.`);
      } finally {
        if (active && !prewarm) {
          setExternalScanLoading(false);
          timeout = window.setTimeout(() => void loadExternalIntelligence(), refreshMilliseconds);
        }
      }
    }

    if (!prewarm) {
      setExternalScanData(cachedData);
      setExternalScanError("");
      setExternalScanLoading(cachedData === null);
    }
    void loadExternalIntelligence();

    return () => {
      active = false;
      if (timeout !== null) window.clearTimeout(timeout);
    };
  }, [chartSource, selectedCoinbaseProduct, selectedStockSymbol, timeframe]);

  useEffect(() => {
    setMarketSnapshot(null);
  }, [chartSource, selectedMarket, timeframe]);

  // Keep external headlines on a slower cadence than the live market scan.
  useEffect(() => {
    let active = true;
    let inFlight = false;
    let hasSavedHeadlines = false;
    let restoredCache = false;
    let controller: AbortController | null = null;

    try {
      const saved = window.localStorage.getItem(`ma-news-cache:${newsCategory}`);
      if (saved) {
        const cached = parseCachedNews(JSON.parse(saved), newsCategory);
        if (cached) {
          restoredCache = true;
          hasSavedHeadlines = cached.articles.length > 0;
          setNews(cached.articles);
          setNewsFetchedCategory(newsCategory);
          setNewsUpdated(new Date(cached.retrievedAt).toLocaleTimeString());
          setNewsStatus(
            hasSavedHeadlines ? "Showing saved headlines · refreshing" : "Refreshing headlines"
          );
        }
      }
    } catch (error) {
      console.warn("Could not restore saved headlines.", error);
    }
    if (!restoredCache) {
      setNews([]);
      setNewsFetchedCategory(newsCategory);
      setNewsUpdated("");
    }

    async function loadNews() {
      if (!active || inFlight) return;
      inFlight = true;
      controller = new AbortController();
      setNewsRefreshing(true);
      if (!hasSavedHeadlines) setNewsStatus("Loading headlines");

      try {
        const response = await fetch(
          `/api/news?category=${encodeURIComponent(newsCategory)}`,
          { cache: "no-store", signal: controller.signal }
        );
        const data = await response.json();
        if (!response.ok) {
          throw new Error("News refresh failed.");
        }
        const retrievedAt = typeof data.retrievedAt === "string"
          ? data.retrievedAt
          : new Date().toISOString();
        const parsed = parseCachedNews({
          category: data.category,
          retrievedAt,
          articles: data.articles,
        }, newsCategory);
        if (!parsed) throw new Error("News response had an invalid format.");

        if (!active) return;
        setNews(parsed.articles);
        setNewsFetchedCategory(newsCategory);
        setNewsUpdated(new Date(parsed.retrievedAt).toLocaleTimeString());
        hasSavedHeadlines = parsed.articles.length > 0;
        setNewsStatus(data.stale
          ? "Showing cached headlines"
          : `${data.provider || "News provider"} · ${parsed.articles.length} articles`);
        try {
          window.localStorage.setItem(
            `ma-news-cache:${newsCategory}`,
            JSON.stringify(parsed)
          );
        } catch (error) {
          console.warn("Could not save headlines for offline use.", error);
        }
      } catch {
        if (!active || controller?.signal.aborted) return;
        setNewsStatus(
          hasSavedHeadlines
            ? "Update unavailable · showing saved headlines"
            : "News unavailable · tap Refresh to retry"
        );
      } finally {
        inFlight = false;
        if (active) setNewsRefreshing(false);
      }
    }

    void loadNews();

    const refreshWhenOnline = () => void loadNews();
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void loadNews();
    };
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadNews();
    }, 180000);
    window.addEventListener("online", refreshWhenOnline);
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(interval);
      window.removeEventListener("online", refreshWhenOnline);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [newsCategory, newsRetry]);

  useEffect(() => {
    if (newsFetchedCategory !== newsCategory) return;
    if (!news.length) {
      if (newsUpdated) {
        setNewsBrief("");
        setNewsBriefUpdated("");
        setNewsBriefStatus("No headlines to analyze");
      }
      return;
    }

    const articles = news.slice(0, 8).map((article) => ({
      title: article.title,
      source: article.source,
      published: article.published,
    }));
    const key = JSON.stringify([selectedMarket, newsCategory, articles]);
    if (lastNewsBriefKey.current === key) return;

    lastNewsBriefKey.current = key;
    const controller = new AbortController();
    let active = true;
    setNewsBrief("");
    setNewsBriefUpdated("");
    setNewsBriefStatus("OpenRouter or local fallback");

    async function analyzeNews() {
      try {
        const response = await fetch("/api/news/brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ market: selectedMarket, articles }),
          signal: controller.signal,
        });
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "News analysis unavailable.");
        }

        if (!active) return;
        setNewsBrief(data.brief);
        setNewsBriefStatus(
          `${data.mode || "Unknown mode"}${data.model ? ` · ${data.model}` : ""}${data.fallbackReason ? " · OpenRouter unavailable" : ""}`
        );
        setNewsBriefUpdated(new Date().toLocaleTimeString());
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        lastNewsBriefKey.current = "";
        setNewsBriefStatus(
          error instanceof Error ? error.message : "News analysis unavailable."
        );
      }
    }

    void analyzeNews();

    return () => {
      active = false;
      controller.abort();
    };
  }, [news, newsCategory, newsFetchedCategory, newsUpdated, selectedMarket]);

  function navigate(view: string, target: string) {
    setActiveView(view);

    document.getElementById(target)?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }

  function toggleStrategy(strategy: StrategyId) {
    setActiveStrategies((current) =>
      current.includes(strategy)
        ? current.filter((item) => item !== strategy)
        : [...current, strategy]
    );
  }

  function addWatchlistSymbol() {
    const symbol = newSymbol.trim().toUpperCase().replace("/", "-");

    if (!/^[A-Z0-9]+-[A-Z0-9]+$/.test(symbol)) return;

    if (!watchlist.includes(symbol)) {
      setWatchlist((old) => [...old, symbol]);
    }

    setNewSymbol("");
  }

  function saveTrade() {
    const entry = Number(tradeEntry);
    const exit = Number(tradeExit);

    if (
      !Number.isFinite(entry) ||
      !Number.isFinite(exit) ||
      entry <= 0 ||
      exit <= 0
    ) {
      return;
    }

    const pnl = tradeSide === "LONG" ? exit - entry : entry - exit;

    setJournal((old) => [
      {
        id: Date.now(),
        symbol: tradeSymbol.trim().toUpperCase(),
        side: tradeSide,
        entry,
        exit,
        notes: tradeNotes.trim(),
        pnl,
        ...(tradePlanFollowed && {
          planFollowed: tradePlanFollowed === "followed",
        }),
        ...(tradeEmotion && { emotion: tradeEmotion }),
      },
      ...old,
    ]);

    setTradeEntry("");
    setTradeExit("");
    setTradeNotes("");
    setTradePlanFollowed("");
    setTradeEmotion("");
  }

  async function sendMessage(
    questionOverride?: string,
    voiceMode = false
  ): Promise<string | null> {
    const question = (questionOverride ?? draft).trim();

    if (!question || sending) return null;

    const nextMessages: Message[] = [
      ...messages,
      { role: "user", content: question },
    ];

    setMessages(nextMessages);
    setDraft("");
    setSending(true);

    // Send the current dashboard information as a string.
    // The chat API reads this as body.marketContext.
    const marketContext = JSON.stringify(
      {
        selectedMarket,
        timeframe: timeframeLabel,
        scannerSource: scanData?.source || "Unavailable",
        scannerCandleCount: scanData?.candleCount ?? null,
        scannerRetrievedAt: scanData?.retrievedAt ?? null,
        scannerStale: scanData?.stale ?? null,
        scannerMissingCandleCount: scanData?.missingCandleCount ?? null,
        scannerLastPrice: scanData?.lastPrice ?? null,
        scannerLastCandleTime: scanData?.lastCandleTime ?? null,
        setups,
        latestAnalysis: scanData?.analysis ?? null,
        scannerError: scanError,
        chartSnapshot: marketSnapshot,
        journalProfile: tradingProfile,
        newsBrief,
        newsBriefStatus,
        newsCategory,
        headlines: news.slice(0, 12).map((article) => ({
          title: article.title,
          publisher: article.source,
          published: article.published,
          url: article.url,
        })),
        newsStatus,
        newsUpdated,
      },
      null,
      2
    );

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(25_000),
        body: JSON.stringify({
          messages: nextMessages,
          marketContext,
          voiceMode,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Local market analysis request failed.");
      }

      const reply = typeof data.reply === "string"
        ? data.reply
        : "I couldn't form a response from the current market context.";
      setMessages([
        ...nextMessages,
        {
          role: "assistant",
          content: reply,
          mode: data.mode === "LOCAL INTELLIGENCE" ? data.mode : undefined,
        },
      ]);
      return reply;
    } catch (error) {
      console.warn("Advisor request failed.", error);
      setMessages([
        ...nextMessages,
        {
          role: "assistant",
          content: error instanceof Error && error.name === "TimeoutError"
            ? "That took longer than expected, and I lost the connection. Please try me again."
            : "I couldn't reach the advisor just now. Please try again.",
        },
      ]);
      return null;
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand-mark">MA</div>

        <div className="brand-name">
          MARKET ADVISOR <span>AI</span>
        </div>

        <div className="side-label">COMMAND</div>

        {[
          ["Overview", "overview", "◈"],
          ["Market scanner", "scanner", "⌁"],
          ["Trading lab", "trading-lab", "◉"],
          ["Paper analytics", "analytics", "▥"],
          ["News", "news", "▤"],
          ["OpenRouter Copilot", "advisor", "✳"],
          ["Trade journal", "journal", "▧"],
          ["Watchlist", "watchlist", "◎"],
        ].map(([label, target, symbol]) => (
          <button
            key={target}
            className={`nav-item ${
              activeView === label ? "active" : ""
            }`}
            onClick={() => navigate(label, target)}
          >
            {symbol} {label}
          </button>
        ))}

        <div className="side-bottom">
          <span className="online-dot" />
          Dashboard active
          <small>Paper simulation · No live orders</small>
        </div>
      </aside>

      <nav className="mobile-bottom-nav" aria-label="Primary navigation">
        {[
          ["Overview", "overview", "◈"],
          ["Scanner", "scanner", "⌁"],
          ["Coach", "coach", "✳"],
          ["Paper bot", "paper-bot", "◉"],
          ["Journal", "journal", "▧"],
        ].map(([label, target, symbol]) => (
          <button
            key={target}
            type="button"
            className={activeView === label ? "active" : ""}
            onClick={() => navigate(label, target)}
          >
            <span aria-hidden="true">{symbol}</span>
            <small>{label}</small>
          </button>
        ))}
      </nav>

      <section className="main-area">
        <header className="topbar">
          <div>
            <div className="eyebrow">PERSONAL MARKET INTELLIGENCE</div>
            <h1>Command center</h1>
          </div>

          <div className="top-status">
            <span className="online-dot" />
            SYSTEM ONLINE
          </div>
        </header>

        <section id="overview" className="welcome">
          <div>
            <div className="eyebrow">YOUR TRADING PARTNER</div>
            <h2>See the market. Understand the move.</h2>
            <p>
              Your chart, setup analysis, global headlines and AI explanations
              in one workspace.
            </p>
          </div>

          <div className="welcome-symbol">◈</div>
        </section>

        <section className="metrics">
          <article className="panel metric">
            <div className="metric-label">VEST PERP · SCANNER</div>
            <div className="metric-value">
              {selectedMarket.replace("-", "/")}
            </div>
            <div className="metric-foot">Paper-bot and scanner market</div>
          </article>

          <article className="panel metric">
            <div className="metric-label">SCANNER STATUS</div>
            <div className="metric-value feed-value">
              {scanError ? (scanData ? "Delayed" : "Unavailable") : scanData ? "Connected" : "Loading"}
            </div>
            <div className="metric-foot">
              {scanError
                ? `${scanError} · ${scanData ? "last successful scan retained" : "no successful scan for this selection"}`
                : scanData
                ? `${scanData.candleCount ?? "—"} candles · ${
                    scanData.source || "Unknown source"
                  }`
                : "Waiting for data"}
            </div>
          </article>

          <article className="panel metric">
            <div className="metric-label">LONG ANALYSIS</div>
            <div className="metric-value feed-value">
              {longSetup?.stage || "Waiting"}
            </div>
            <div className="metric-foot">{timeframeLabel} scanner</div>
          </article>

          <article className="panel metric">
            <div className="metric-label">SHORT ANALYSIS</div>
            <div className="metric-value feed-value">
              {shortSetup?.stage || "Waiting"}
            </div>
            <div className="metric-foot">{timeframeLabel} scanner</div>
          </article>
        </section>

        <section className="metrics account-progress-metrics" aria-label="Selected funded account progress">
          <article className="panel metric">
            <div className="metric-label">SELECTED ACCOUNT</div>
            <div className="metric-value">{formatMoney(fundedPlan.startingBalance)}</div>
            <div className="metric-foot">
              {fundedPlan.program === "evaluation" ? "Evaluation" : "Instant funded"}
            </div>
          </article>
          <article className="panel metric">
            <div className="metric-label">PAPER BOT EQUITY</div>
            <div className="metric-value">{formatMoney(paperEquity)}</div>
            <div className="metric-foot">Same selected account</div>
          </article>
          <article className="panel metric">
            <div className="metric-label">
              {fundedPlan.program === "evaluation" ? "PROFIT GOAL REMAINING" : "EVAL PROFIT GOAL"}
            </div>
            <div className="metric-value">
              {accountProgress.profitRemaining === null
                ? "—"
                : formatMoney(accountProgress.profitRemaining)}
            </div>
            <div className="metric-foot">
              {accountProgress.profitTarget === null
                ? "Instant funded · no evaluation target"
                : `${formatMoney(accountProgress.profitProgress)} / ${formatMoney(accountProgress.profitTarget)}`}
            </div>
          </article>
          <article className="panel metric">
            <div className="metric-label">DRAWDOWN ROOM REMAINING</div>
            <div className="metric-value">
              {formatMoney(accountProgress.drawdownRemaining)}
            </div>
            <div className="metric-foot">
              {accountProgress.drawdownBreached
                ? "Limit reached · paper bot stopped"
                : `Floor ${formatMoney(accountProgress.drawdownFloor)}`}
            </div>
          </article>
        </section>

        <EvaluationStrategyPanel
          plan={fundedPlan}
          onPlanChange={setFundedPlan}
          summary={paperSummary}
          selectedStrategies={enabledStrategies}
          onStrategyToggle={(strategy) =>
            handleEnabledStrategiesChange(
              enabledStrategies.includes(strategy)
                ? enabledStrategies.filter((item) => item !== strategy)
                : [...enabledStrategies, strategy]
            )
          }
        />

        <section className="content-grid">
          <div className="panel chart-panel">
            <div className="panel-heading">
              <div>
                <div className="eyebrow">LIVE MARKET INTELLIGENCE</div>
                <h3>
                  {chartSource === "vest"
                    ? "Vest Markets Live"
                    : chartSource === "coinbase"
                      ? `Coinbase · ${selectedCoinbaseProduct.replace("-", "")}`
                      : `Stocks · ${selectedStockSymbol}`}
                </h3>
              </div>
              <label className="chart-market-picker">
                Market
                <select
                  aria-label="Select chart market"
                  value={selectedChartMarket}
                  onChange={(event) => handleChartMarketChange(event.target.value)}
                >
                  <optgroup label="Vest perpetuals">
                    {MARKET_PRODUCTS.map((product) => (
                      <option key={product} value={product}>{product}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Coinbase crypto spot">
                    {COINBASE_PRODUCTS.map((product) => (
                      <option key={product} value={product}>{product.replace("-", "")}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Stocks · Alpaca IEX">
                    {ALPACA_STOCK_SYMBOLS.map((symbol) => (
                      <option key={symbol} value={symbol}>{symbol}</option>
                    ))}
                  </optgroup>
                  <optgroup label="CME futures">
                    {UNAVAILABLE_FUTURES.map((market) => (
                      <option key={market.value} value={market.value} disabled>
                        {market.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
            </div>

            <LiveMarketCoach
              market={chartSource === "vest"
                ? selectedMarket
                : chartSource === "coinbase"
                  ? selectedCoinbaseProduct
                  : selectedStockSymbol}
              timeframe={timeframeLabel}
              provider={chartSource === "vest"
                ? "Vest Markets"
                : chartSource === "coinbase"
                  ? "Coinbase Exchange"
                  : "Alpaca IEX"}
              analysis={coachScanData?.analysis}
              lastUpdated={coachScanData?.retrievedAt}
              loading={chartSource !== "vest" && externalScanLoading}
              stale={Boolean(coachScanData?.stale)}
              error={coachScanError}
            />

            <MarketChart
              key={`${chartSource}:${selectedChartMarket}`}
              provider={chartSource}
              market={selectedChartMarket}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              setups={coachScanData?.setups ?? EMPTY_SETUPS}
              onMarketUpdate={handleMarketUpdate}
              onVoiceMessage={(question) => sendMessage(question, true)}
              voiceBusy={sending}
              paperSummary={chartSource === "vest" ? paperSummary : null}
              keyLevels={coachScanData?.analysis?.keyLevels}
              coachAnalysis={coachScanData?.analysis}
            />

            <p className="chart-note">
              {chartSource === "vest"
                ? "Vest chart and scanner share the selected market and timeframe. Scanner observations are analytical candidates, not guaranteed entries."
                : chartSource === "coinbase"
                  ? `Coinbase ${selectedCoinbaseProduct} spot with live ticker updates and matching market intelligence. Paper trading remains on Vest perpetuals.`
                  : `Alpaca IEX ${selectedStockSymbol} live trades and matching market intelligence. IEX has partial venue coverage; paper trading remains on Vest perpetuals.`}
            </p>
          </div>

          <div id="scanner" className="panel scanner-panel">
            <div className="eyebrow">
              BOT&apos;S EYES · {selectedMarket.replace("-", "/")}
            </div>

            <h3>What the scanner sees</h3>

            <p className="muted">
              {scanError
                ? `Latest refresh failed: ${scanError} · showing last successful scan if available`
                : scanData
                ? `${scanData.candleCount ?? "—"} candles · ${
                    scanData.source || "Unknown source"
                  } · ${timeframeLabel} data`
                : scanLoading
                    ? "Loading scanner data..."
                    : "Waiting for candle data"}
            </p>

            <div className="scan-refresh">
              <ScannerRefreshStatus
                nextAt={scanNextAt}
                lastCheckedAt={scanCheckedAt}
                intervalSeconds={scanIntervalSeconds}
              />
            </div>

            {setups.length > 0 ? (
              setups.map((setup) => (
                <div className="setup-result" key={setup.direction}>
                  <div className="setup-result-top">
                    <strong
                      className={
                        setup.direction === "LONG" ? "positive" : "negative"
                      }
                    >
                      {setup.direction}
                    </strong>

                    <span className="setup-stage">{setup.stage}</span>
                  </div>

                  <p>{setup.explanation}</p>

                  {setup.liquidityLevel != null && (
                    <small>
                      Liquidity reference: {fmt(setup.liquidityLevel)}
                    </small>
                  )}

                  {setup.sweepPrice != null && (
                    <small>Sweep extreme: {fmt(setup.sweepPrice)}</small>
                  )}

                  {setup.structureLevel != null && (
                    <small>
                      Structure level: {fmt(setup.structureLevel)}
                    </small>
                  )}

                  {setup.fvg && (
                    <small>
                      FVG zone: {fmt(setup.fvg.low)} – {fmt(setup.fvg.high)}
                    </small>
                  )}

                  {setup.invalidation != null && (
                    <small>Invalidation: {fmt(setup.invalidation)}</small>
                  )}

                  {setup.entryZone &&
                    setup.stopLoss != null &&
                    setup.target1 != null &&
                    setup.target2 != null && (
                      <div className="setup-plan">
                        <strong>Conditional reference levels</strong>
                        <small>
                          Entry area: {fmt(setup.entryZone.low)} –{" "}
                          {fmt(setup.entryZone.high)}
                        </small>
                        <small>Stop / invalidation: {fmt(setup.stopLoss)}</small>
                        <small>
                          Targets: {fmt(setup.target1)} (1R) ·{" "}
                          {fmt(setup.target2)} (2R)
                        </small>
                        <small>
                          Illustrative only; fees, slippage and execution are
                          not included.
                        </small>
                      </div>
                    )}

                  {setup.sweepTime != null && (
                    <small>Sweep candle: {formatTime(setup.sweepTime)}</small>
                  )}

                  {setup.bosTime != null && (
                    <small>BOS candle: {formatTime(setup.bosTime)}</small>
                  )}

                  {setup.retestTime != null && (
                    <small>Retest candle: {formatTime(setup.retestTime)}</small>
                  )}
                </div>
              ))
            ) : (
              <div className="empty-state">
                {scanError ||
                  (scanLoading
                    ? "Loading scanner results…"
                    : "No qualifying setup currently detected.")}
              </div>
            )}

            <div className="indicator-grid">
              <div>
                <small>EMA 20 / 50 / 200</small>
                <strong>
                  {scanData?.analysis
                    ? `${fmt(scanData.analysis.indicators.ema20)} / ${fmt(scanData.analysis.indicators.ema50)} / ${fmt(scanData.analysis.indicators.ema200)}`
                    : "Unavailable"}
                </strong>
              </div>
              <div>
                <small>RSI 14</small>
                <strong>{scanData?.analysis?.indicators.rsi14?.toFixed(1) ?? "Unavailable"}</strong>
              </div>
              <div>
                <small>MACD</small>
                <strong>Not calculated</strong>
              </div>
              <div>
                <small>VWAP</small>
                <strong>Not calculated</strong>
              </div>
              <div>
                <small>ATR</small>
                <strong>{fmt(scanData?.analysis?.indicators.atr14)}</strong>
              </div>
              <div>
                <small>Volume</small>
                <strong>
                  {scanData?.analysis?.indicators.volumeRatio20 == null
                    ? "Unavailable"
                    : `${scanData.analysis.indicators.volumeRatio20.toFixed(2)}× 20-bar average`}
                </strong>
              </div>
            </div>

            <div className="scanner-note">
              These are rule-based observations, not confirmed trade
              instructions. A setup can become stale or invalidated.
            </div>
          </div>
        </section>

        <MarketFlowPanel />

        <TradingLab
          market={selectedMarket}
          timeframeLabel={timeframeLabel}
          snapshot={marketSnapshot}
          setups={setups}
          scannerAvailable={Boolean(scanData) && !scanError}
          scannerStale={Boolean(scanData?.stale)}
          activeStrategies={activeStrategies}
          onStrategyToggle={toggleStrategy}
        />

        <PaperTradingDesk
          key={fundedAccountKey}
          accountPlan={fundedPlan}
          enabledStrategies={enabledStrategies}
          onEnabledStrategiesChange={handleEnabledStrategiesChange}
          market={selectedMarket}
          snapshot={marketSnapshot}
          signals={scanData?.paperTrading?.strategySignals ?? EMPTY_PAPER_SIGNALS}
          journalTrades={journal}
          scannerAvailable={Boolean(scanData) && !scanError}
          scannerStale={Boolean(scanData?.stale)}
          onSummaryChange={handlePaperSummaryUpdate}
        />

        <section id="news" className="panel feature-panel news-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">GLOBAL MARKET INTELLIGENCE</div>
              <h3>News desk</h3>
              <p className="muted">
                Market candles and analysis refresh every 10 seconds. External
                headlines via GDELT refresh every three minutes.
              </p>
            </div>

            <div className="news-feed-controls">
              <span className="feed-pill" aria-live="polite">{newsStatus}</span>
              <button
                type="button"
                className="news-refresh"
                onClick={() => setNewsRetry((retry) => retry + 1)}
                disabled={newsRefreshing}
              >
                {newsRefreshing ? "Refreshing…" : "Refresh"}
              </button>
            </div>
          </div>

          <div className="category-tabs">
            {CATEGORIES.map((category) => (
              <button
                key={category}
                className={newsCategory === category ? "selected" : ""}
                onClick={() => setNewsCategory(category)}
              >
                {category}
              </button>
            ))}
          </div>

          <div className="news-brief">
            <div className="news-brief-heading">
              <strong>MARKET NEWS ANALYSIS · {selectedMarket}</strong>
              <span>
                {newsBriefStatus}
                {newsBriefUpdated ? ` · ${newsBriefUpdated}` : ""}
              </span>
            </div>
            <p>
              {newsBrief ||
                "A focused market-news read will appear when headlines are available."}
            </p>
            <small>
              Re-analyzes only when the headline set or selected market changes;
              headlines are not verified facts or trade signals.
            </small>
          </div>

          <div className="news-meta">
            Last retrieved: {newsUpdated || "Waiting"} · Headlines may be
            delayed; open the publisher for the full report.
          </div>

          <div className="news-list">
            {news.map((article, index) => (
              <article
                className="news-item"
                key={`${article.url}-${index}`}
              >
                <div className="news-source">
                  {article.source}
                  {article.country ? ` · ${article.country}` : ""}
                </div>

                <a href={article.url} target="_blank" rel="noreferrer">
                  {article.title}
                </a>

                <small>
                  {article.published ||
                    "Publication time not supplied by provider"}
                </small>
              </article>
            ))}

            {news.length === 0 && (
              <div className="empty-state">{newsStatus}</div>
            )}
          </div>
        </section>

        <section id="advisor" className="panel advisor-panel">
          <div className="advisor-header">
            <div>
              <div className="eyebrow">LIVE MARKET CONTEXT</div>
              <h3>Talk to your market advisor</h3>
              <p className="muted">
                Ask: &quot;What are you seeing?&quot;, &quot;What confirms the
                entry?&quot; or &quot;What invalidates this setup?&quot;
              </p>
            </div>

            <div className="ai-orb">✳</div>
          </div>

          <div className="context-strip">
            <span>
              Market: <b>{selectedMarket}</b>
            </span>
            <span>
              Scanner:{" "}
              <b>
                {scanError
                  ? scanData ? "Delayed" : "Unavailable"
                  : scanData?.stale
                  ? "Stale"
                  : scanData
                  ? "Connected"
                  : "Unavailable"}
                {scanData?.missingCandleCount
                  ? ` · ${scanData.missingCandleCount} gaps`
                  : ""}
              </b>
            </span>
            <span>
              Headlines: <b>{news.length}</b>
            </span>
            <span>
              Scanner timeframe: <b>{timeframeLabel}</b>
            </span>
          </div>

          <div className="chat-messages">
            {messages.map((message, index) => (
              <div
                className={`chat-message ${message.role}`}
                key={`${index}-${message.role}`}
              >
                <span className="chat-avatar">
                  {message.role === "assistant" ? "MA" : "YOU"}
                </span>

                <div>
                  <small>
                    {message.role === "assistant" ? "MARKET ADVISOR" : "YOU"}
                    {message.role === "assistant" && message.mode === "LOCAL INTELLIGENCE"
                      ? " · LOCAL INTELLIGENCE"
                      : ""}
                  </small>
                  <p>{message.content}</p>
                </div>
              </div>
            ))}

            {sending && (
              <div className="typing">Thinking…</div>
            )}
          </div>

          <form
            className="chat-form"
            onSubmit={(event) => {
              event.preventDefault();
              void sendMessage();
            }}
          >
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={`Ask about ${selectedMarket}, the current setup or today's news…`}
            />

            <button disabled={sending || !draft.trim()}>
              {sending ? "Thinking…" : "Send ↗"}
            </button>
          </form>

          <div className="chat-foot">
            I use the current dashboard context to explain signals and risks.
            This advisor does not place real trade orders.
          </div>
        </section>

        <section id="journal" className="panel feature-panel">
          <div className="eyebrow">TRADE RECORDS</div>
          <h3>Trading journal</h3>

          <p className="muted">
            Manually record completed trades. These are not brokerage
            transactions.
          </p>

          <div className="journal-form">
            <label>
              Market
              <input
                value={tradeSymbol}
                onChange={(event) =>
                  setTradeSymbol(event.target.value.toUpperCase())
                }
              />
            </label>

            <label>
              Direction
              <select
                value={tradeSide}
                onChange={(event) =>
                  setTradeSide(event.target.value as "LONG" | "SHORT")
                }
              >
                <option value="LONG">LONG</option>
                <option value="SHORT">SHORT</option>
              </select>
            </label>

            <label>
              Entry
              <input
                type="number"
                min="0"
                step="any"
                value={tradeEntry}
                onChange={(event) => setTradeEntry(event.target.value)}
              />
            </label>

            <label>
              Exit
              <input
                type="number"
                min="0"
                step="any"
                value={tradeExit}
                onChange={(event) => setTradeExit(event.target.value)}
              />
            </label>

            <label>
              Plan follow-through
              <select
                value={tradePlanFollowed}
                onChange={(event) => {
                  const value = event.target.value;
                  setTradePlanFollowed(
                    value === "followed" || value === "deviated" ? value : ""
                  );
                }}
              >
                <option value="">Not recorded</option>
                <option value="followed">Followed plan</option>
                <option value="deviated">Deviated from plan</option>
              </select>
            </label>

            <label>
              Mindset (optional)
              <select
                value={tradeEmotion}
                onChange={(event) => {
                  setTradeEmotion(
                    EMOTION_TAGS.find(
                      (emotion) => emotion === event.target.value
                    ) ?? ""
                  );
                }}
              >
                <option value="">Not recorded</option>
                <option value="calm">Calm</option>
                <option value="fomo">FOMO</option>
                <option value="fear">Fear</option>
                <option value="revenge">Revenge trading</option>
                <option value="other">Other</option>
              </select>
            </label>

            <label className="notes-field">
              Notes
              <input
                value={tradeNotes}
                onChange={(event) => setTradeNotes(event.target.value)}
                placeholder="Reason for trade"
              />
            </label>

            <button
              className="primary-action"
              type="button"
              onClick={saveTrade}
              disabled={
                !tradeSymbol.trim() ||
                !tradeEntry ||
                !tradeExit ||
                Number(tradeEntry) <= 0 ||
                Number(tradeExit) <= 0
              }
            >
              Save trade
            </button>
          </div>

          <div className="journal-summary">
            <div>
              <small>TRADES</small>
              <strong>{journal.length}</strong>
            </div>
            <div>
              <small>WIN RATE</small>
              <strong>{winRate}{winRate === "—" ? "" : "%"}</strong>
            </div>
            <div>
              <small>NET PRICE DIFFERENCE</small>
              <strong>{journal.length ? totalPnl.toFixed(2) : "—"}</strong>
            </div>
          </div>

          <div className="trading-coach-profile">
            <div className="eyebrow">PERSONAL COACH PROFILE</div>
            <h4>Learning from your journal</h4>
            <p className="muted">
              Descriptive patterns from your saved records, not predictions.
              Add process tags to make habit feedback more useful.
            </p>

            <div className="journal-summary coach-profile-metrics">
              <div>
                <small>RECORDED TRADES</small>
                <strong>{tradingProfile.tradeCount}</strong>
              </div>
              <div>
                <small>RECORDED WIN RATE</small>
                <strong>
                  {tradingProfile.winRatePct == null
                    ? "—"
                    : `${tradingProfile.winRatePct}%`}
                </strong>
              </div>
              <div>
                <small>AVG PRICE CHANGE / TRADE</small>
                <strong>
                  {tradingProfile.averageReturnPct == null
                    ? "—"
                    : `${tradingProfile.averageReturnPct > 0 ? "+" : ""}${tradingProfile.averageReturnPct}%`}
                </strong>
              </div>
              <div>
                <small>PLAN TAGGED FOLLOWED</small>
                <strong>
                  {tradingProfile.planFollowedCount
                    ? `${tradingProfile.planFollowedCount} · ${tradingProfile.planFollowedWinRatePct}% wins`
                    : "Not enough data"}
                </strong>
              </div>
            </div>

            <ul className="coach-profile-insights">
              {tradingProfile.insights.map((insight) => (
                <li key={insight}>{insight}</li>
              ))}
            </ul>

            <p className="chat-foot">
              Your journal stays in this browser. When you chat, the AI gets
              aggregate profile metrics only—not individual trades or notes.
            </p>
          </div>

          {journal.map((trade) => (
            <div className="journal-entry" key={trade.id}>
              <div>
                <strong>
                  {trade.symbol} · {trade.side}
                </strong>
                <small>
                  {trade.entry} → {trade.exit}
                </small>
                {trade.notes && <small>{trade.notes}</small>}
                {trade.planFollowed !== undefined && (
                  <small>
                    Plan: {trade.planFollowed ? "followed" : "deviated"}
                  </small>
                )}
                {trade.emotion && <small>Mindset: {trade.emotion}</small>}
              </div>

              <strong className={trade.pnl >= 0 ? "positive" : "negative"}>
                {trade.pnl >= 0 ? "+" : ""}
                {trade.pnl.toFixed(2)}
              </strong>

              <button
                className="remove-action"
                type="button"
                onClick={() =>
                  setJournal((old) =>
                    old.filter((item) => item.id !== trade.id)
                  )
                }
              >
                Delete
              </button>
            </div>
          ))}

          <p className="chat-foot">
            Price difference per unit only, before fees and position size.
          </p>
        </section>

        <section id="watchlist" className="panel feature-panel">
          <div className="eyebrow">YOUR MARKETS</div>
          <h3>Watchlist</h3>

          <p className="muted">
            Saved symbols in this browser. Data availability depends on the
            connected provider.
          </p>

          <form
            className="watchlist-form"
            onSubmit={(event) => {
              event.preventDefault();
              addWatchlistSymbol();
            }}
          >
            <input
              value={newSymbol}
              onChange={(event) => setNewSymbol(event.target.value)}
              placeholder="Add symbol, e.g. BTC-PERP"
            />

            <button
              className="primary-action"
              type="submit"
              disabled={!newSymbol.trim()}
            >
              Add market
            </button>
          </form>

          {watchlist.map((symbol) => (
            <div className="watchlist-item" key={symbol}>
              <strong>{symbol}</strong>
              <span className="muted">Saved</span>

              <button
                className="remove-action"
                type="button"
                onClick={() =>
                  setWatchlist((old) => old.filter((item) => item !== symbol))
                }
              >
                Remove
              </button>
            </div>
          ))}
        </section>

        <footer>
          <strong>Made by Lil Jo</strong>
          <span>
            MARKET ADVISOR AI · Paper trading only · No live orders
          </span>
          <span className="family-note">
            For Taleiya and Kayn: I love you. I’m grateful for the knowledge God
            has given me, and I’ll keep working toward our dreams together.
          </span>
        </footer>
      </section>

      <style jsx global>{`
        * {
          box-sizing: border-box;
        }

        html {
          scroll-behavior: smooth;
        }

        body {
          margin: 0;
          background: #080d16;
          color: #edf3ff;
          font-family: Inter, system-ui, Arial, sans-serif;
        }

        button,
        input,
        select {
          font: inherit;
        }

        button {
          cursor: pointer;
        }

        .app-shell {
          min-height: 100vh;
          display: flex;
          background: radial-gradient(
            ellipse at 70% 0%,
            #14233a 0%,
            #080d16 48%
          );
        }

        .sidebar {
          width: 238px;
          flex-shrink: 0;
          border-right: 1px solid #1d2a3d;
          padding: 27px 18px;
          display: flex;
          flex-direction: column;
          background: #080e18e8;
        }

        .brand-mark {
          width: 42px;
          height: 42px;
          border: 1px solid #3a83a9;
          color: #7ee5e2;
          display: grid;
          place-items: center;
          border-radius: 13px;
          font-weight: 800;
        }

        .brand-name {
          font-size: 12px;
          letter-spacing: 1.5px;
          font-weight: 800;
          margin-top: 13px;
        }

        .brand-name span {
          color: #6edbd4;
        }

        .side-label,
        .eyebrow {
          color: #7e91ad;
          font-size: 10px;
          letter-spacing: 1.8px;
          font-weight: 800;
        }

        .side-label {
          margin: 48px 0 14px 10px;
        }

        .mobile-bottom-nav {
          display: none;
        }

        .nav-item {
          width: 100%;
          padding: 13px 12px;
          color: #8496b0;
          border: 0;
          border-radius: 9px;
          display: flex;
          gap: 12px;
          margin-bottom: 5px;
          font-size: 12px;
          background: transparent;
          text-align: left;
        }

        .nav-item.active {
          color: #e9ffff;
          background: #183044;
          border: 1px solid #28516a;
        }

        .side-bottom {
          margin-top: auto;
          padding: 14px 10px;
          font-size: 12px;
          color: #b3c2d6;
        }

        .side-bottom small {
          display: block;
          color: #72849d;
          margin: 9px 0 0 15px;
          line-height: 1.5;
        }

        .online-dot {
          display: inline-block;
          width: 7px;
          height: 7px;
          background: #51d6a1;
          border-radius: 50%;
          margin-right: 7px;
          box-shadow: 0 0 10px #51d6a188;
        }

        .main-area {
          width: min(1600px, 100%);
          margin: 0 auto;
          padding: 28px 34px 22px;
          min-width: 0;
        }

        .topbar,
        .panel-heading,
        .section-heading,
        .advisor-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
        }

        h1 {
          font-size: 24px;
          margin: 6px 0 0;
        }

        h2 {
          font-size: clamp(20px, 3vw, 29px);
          margin: 9px 0 7px;
        }

        h3 {
          margin: 6px 0 8px;
          font-size: 17px;
        }

        .top-status,
        .feed-pill {
          font-size: 10px;
          letter-spacing: 1px;
          color: #a9bad0;
          border: 1px solid #263b50;
          padding: 9px 12px;
          border-radius: 30px;
          white-space: nowrap;
        }

        .welcome {
          margin-top: 24px;
          border: 1px solid #29415a;
          background: linear-gradient(110deg, #13283b, #101c2c 70%, #152b37);
          border-radius: 16px;
          padding: 25px 28px;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }

        .welcome p,
        .muted {
          color: #91a4bd;
          font-size: 13px;
          line-height: 1.6;
          margin: 0;
        }

        .welcome-symbol {
          color: #62d9d2;
          font-size: 64px;
          opacity: 0.55;
          padding: 0 24px;
        }

        .metrics {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 14px;
          margin: 16px 0;
        }

        .panel {
          background: linear-gradient(145deg, #111d2c, #0e1724);
          border: 1px solid #23354a;
          border-radius: 14px;
        }

        .metric {
          padding: 18px 19px;
          min-width: 0;
        }

        .metric-label {
          color: #8498b3;
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 1.3px;
        }

        .metric-value {
          font-size: clamp(17px, 1.8vw, 24px);
          font-weight: 750;
          margin: 13px 0 7px;
          overflow-wrap: anywhere;
        }

        .metric-foot {
          font-size: 11px;
          color: #788da8;
        }

        .feed-value {
          font-size: 14px;
        }

        .positive {
          color: #5ce0ad;
        }

        .negative {
          color: #ff8585;
        }

        .content-grid {
          display: grid;
          grid-template-columns: minmax(0, 1.5fr) minmax(310px, 1fr);
          gap: 14px;
        }

        .chart-panel,
        .scanner-panel {
          padding: 20px;
          min-width: 0;
        }

        .feed-pill {
          padding: 7px 10px;
          font-size: 9px;
        }

        .chart-market-picker {
          display: grid;
          gap: 5px;
          color: #91a4bd;
          font-size: 10px;
        }

        .chart-market-picker select {
          min-width: 190px;
          background: #09121f;
          color: #edf3ff;
          border: 1px solid #2a4057;
          padding: 9px;
          border-radius: 7px;
        }

        .chart-note,
        .chat-foot {
          color: #7387a1;
          font-size: 10px;
          line-height: 1.5;
          margin-top: 12px;
        }

        .scanner-panel > .muted {
          margin-bottom: 12px;
        }

        .setup-result {
          border-top: 1px solid #213146;
          padding: 13px 0;
        }

        .setup-result-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }

        .setup-result-top strong {
          font-size: 13px;
          letter-spacing: 1px;
        }

        .setup-stage {
          color: #8edbd3;
          font-size: 9px;
          letter-spacing: 0.5px;
          text-align: right;
        }

        .setup-result p {
          color: #a6b7cb;
          font-size: 11px;
          line-height: 1.55;
          margin: 8px 0;
        }

        .setup-result small {
          display: block;
          color: #8b9db5;
          font-size: 10px;
          margin-top: 5px;
          overflow-wrap: anywhere;
        }

        .setup-plan {
          background: #101c2b;
          border: 1px solid #2a4057;
          border-radius: 7px;
          margin-top: 10px;
          padding: 9px;
        }

        .setup-plan strong {
          color: #dce8f7;
          display: block;
          font-size: 10px;
          margin-bottom: 5px;
        }

        .scanner-note {
          color: #d4b77c;
          background: #342b1c55;
          border: 1px solid #66502b;
          border-radius: 8px;
          padding: 10px;
          font-size: 10px;
          line-height: 1.5;
          margin-top: 10px;
        }

        .scan-refresh {
          color: #70dcd5;
          font-size: 10px;
          margin: 0 0 13px;
        }

        .indicator-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 7px;
          margin-top: 12px;
        }

        .indicator-grid div {
          background: #0a1421;
          border: 1px solid #21354a;
          border-radius: 8px;
          padding: 9px;
          min-width: 0;
        }

        .indicator-grid small,
        .indicator-grid strong {
          display: block;
        }

        .indicator-grid small {
          color: #8296b1;
          font-size: 9px;
        }

        .indicator-grid strong {
          color: #c6d4e6;
          font-size: 10px;
          margin-top: 5px;
        }

        .feature-panel,
        .advisor-panel {
          margin-top: 15px;
          padding: 21px;
          scroll-margin-top: 20px;
        }

        #overview,
        #scanner,
        #trading-lab,
        #trading-strategies,
        #paper-copy,
        #paper-game,
        #analytics,
        #news,
        #advisor,
        #journal,
        #watchlist {
          scroll-margin-top: 20px;
        }

        .category-tabs {
          display: flex;
          gap: 7px;
          flex-wrap: wrap;
          margin: 17px 0 10px;
        }

        .category-tabs button {
          border: 1px solid #26394d;
          background: #101c2b;
          color: #91a4bd;
          padding: 8px 11px;
          border-radius: 7px;
          font-size: 10px;
          text-transform: capitalize;
        }

        .category-tabs button.selected {
          background: #17413f;
          color: #78e5d8;
          border-color: #327c78;
        }

        .news-brief {
          background: #101c2b;
          border: 1px solid #26394d;
          border-radius: 9px;
          margin: 12px 0;
          padding: 13px;
        }

        .news-brief-heading {
          display: flex;
          justify-content: space-between;
          gap: 10px;
          flex-wrap: wrap;
          color: #70dcd5;
          font-size: 10px;
        }

        .news-brief-heading span,
        .news-brief small {
          color: #7f91aa;
          font-size: 9px;
        }

        .news-brief p {
          color: #c8d5e6;
          font-size: 11px;
          line-height: 1.65;
          white-space: pre-wrap;
          margin: 10px 0 6px;
        }

        .news-meta {
          color: #7387a1;
          font-size: 10px;
          margin: 12px 0;
        }

        .news-feed-controls {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 8px;
          max-width: 100%;
          min-width: 0;
        }

        .news-feed-controls .feed-pill {
          white-space: normal;
          overflow-wrap: anywhere;
          text-align: right;
        }

        .news-refresh {
          flex: 0 0 auto;
          padding: 7px 10px;
          border: 1px solid #2b4359;
          border-radius: 20px;
          background: #122133;
          color: #c7d5e5;
          font-size: 10px;
        }

        .news-refresh:disabled {
          opacity: .6;
        }

        .news-list {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 0 22px;
        }

        .news-item {
          border-top: 1px solid #213146;
          padding: 13px 0;
          min-width: 0;
        }

        .news-source {
          color: #70dcd5;
          font-size: 9px;
          letter-spacing: 0.6px;
          text-transform: uppercase;
        }

        .news-item a {
          display: block;
          color: #e2eaf7;
          text-decoration: none;
          font-size: 12px;
          line-height: 1.5;
          margin: 6px 0;
        }

        .news-item a:hover {
          color: #78e5d8;
        }

        .news-item small {
          color: #7f91aa;
          font-size: 9px;
        }

        .empty-state {
          padding: 20px 0;
          color: #8296b1;
          font-size: 12px;
        }

        .ai-orb {
          width: 39px;
          height: 39px;
          display: grid;
          place-items: center;
          border: 1px solid #387b83;
          border-radius: 50%;
          color: #75e5dc;
          font-size: 22px;
          flex-shrink: 0;
        }

        .context-strip {
          display: flex;
          flex-wrap: wrap;
          gap: 9px;
          margin: 15px 0;
          padding: 11px;
          background: #0a1421;
          border: 1px solid #21354a;
          border-radius: 9px;
          color: #8498b3;
          font-size: 10px;
        }

        .context-strip b {
          color: #dce8f7;
        }

        .chat-messages {
          max-height: 330px;
          overflow-y: auto;
          margin: 16px 0;
          display: flex;
          flex-direction: column;
          gap: 13px;
        }

        .chat-message {
          display: flex;
          gap: 11px;
          align-items: flex-start;
        }

        .chat-avatar {
          flex-shrink: 0;
          font-size: 9px;
          font-weight: 800;
          color: #70dcd5;
          background: #183341;
          padding: 7px;
          border-radius: 7px;
        }

        .chat-message.user .chat-avatar {
          color: #c0cce0;
          background: #263247;
        }

        .chat-message small {
          color: #8296b1;
          font-size: 9px;
          letter-spacing: 1px;
        }

        .chat-message p {
          margin: 4px 0 0;
          color: #d0dced;
          font-size: 12px;
          line-height: 1.65;
          white-space: pre-wrap;
        }

        .typing {
          color: #7c91ac;
          font-size: 11px;
          padding-left: 40px;
        }

        .chat-form,
        .watchlist-form {
          display: flex;
          gap: 9px;
        }

        .chat-form input,
        .watchlist-form input,
        .journal-form input,
        .journal-form select {
          min-width: 0;
          flex: 1;
          background: #09121f;
          border: 1px solid #2a4057;
          border-radius: 9px;
          padding: 12px;
          color: white;
          outline: none;
          font-size: 12px;
        }

        .chat-form input:focus,
        .watchlist-form input:focus,
        .journal-form input:focus,
        .journal-form select:focus {
          border-color: #6bded6;
        }

        .chat-form button,
        .primary-action {
          border: 0;
          border-radius: 9px;
          padding: 0 17px;
          color: #06131a;
          background: #6bded6;
          font-weight: 800;
        }

        button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .journal-form {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 12px;
          margin-top: 20px;
          align-items: end;
        }

        .journal-form label {
          display: flex;
          flex-direction: column;
          gap: 6px;
          color: #8fa3bd;
          font-size: 11px;
          min-width: 0;
        }

        .notes-field {
          grid-column: span 2;
        }

        .journal-summary {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 10px;
          margin: 20px 0;
        }

        .journal-summary div {
          background: #0a1421;
          border: 1px solid #21354a;
          border-radius: 9px;
          padding: 13px;
        }

        .journal-summary small,
        .journal-summary strong {
          display: block;
        }

        .journal-summary small {
          color: #8195af;
          font-size: 9px;
        }

        .journal-summary strong {
          margin-top: 8px;
          font-size: 18px;
        }

        .trading-coach-profile {
          border-top: 1px solid #213146;
          padding-top: 16px;
        }

        .trading-coach-profile h4 {
          color: #e2ebf6;
          margin: 6px 0;
        }

        .coach-profile-metrics {
          grid-template-columns: repeat(4, minmax(0, 1fr));
          margin: 12px 0;
        }

        .coach-profile-insights {
          color: #a6b7cb;
          font-size: 11px;
          line-height: 1.6;
          margin: 12px 0;
          padding-left: 18px;
        }

        .coach-profile-insights li + li {
          margin-top: 6px;
        }

        .journal-entry,
        .watchlist-item {
          display: flex;
          align-items: center;
          gap: 12px;
          justify-content: space-between;
          border-top: 1px solid #213146;
          padding: 13px 0;
        }

        .journal-entry > div {
          min-width: 0;
          flex: 1;
        }

        .journal-entry small {
          display: block;
          color: #8296b1;
          font-size: 10px;
          margin-top: 5px;
        }

        .journal-entry strong,
        .watchlist-item strong {
          font-size: 12px;
        }

        .remove-action {
          color: #e2a0a0;
          background: transparent;
          border: 1px solid #563b45;
          padding: 7px 10px;
          border-radius: 7px;
          font-size: 10px;
        }

        .watchlist-form {
          margin: 20px 0 10px;
        }

        footer {
          display: flex;
          justify-content: space-between;
          gap: 12px;
          color: #6e829d;
          font-size: 9px;
          letter-spacing: 1px;
          padding: 20px 2px 0;
        }

        footer span {
          letter-spacing: 0;
          text-align: right;
        }

        footer .family-note {
          flex-basis: 100%;
          color: #a5b6cb;
          line-height: 1.6;
        }

        @media (max-width: 1050px) {
          .sidebar {
            width: 190px;
          }

          .main-area {
            padding: 22px 18px;
          }

          .metrics {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }

          .content-grid {
            grid-template-columns: 1fr;
          }
        }

        @media (max-width: 650px) {
          .sidebar {
            display: none;
          }

          .main-area {
            padding: 16px 12px calc(84px + env(safe-area-inset-bottom));
          }

          .mobile-bottom-nav {
            position: fixed;
            z-index: 90;
            right: 0;
            bottom: 0;
            left: 0;
            display: grid;
            grid-template-columns: repeat(5, minmax(0, 1fr));
            gap: 2px;
            padding: 7px 8px calc(7px + env(safe-area-inset-bottom));
            border-top: 1px solid #26394d;
            background: rgba(9, 18, 31, .96);
            backdrop-filter: blur(14px);
          }

          .mobile-bottom-nav button {
            display: grid;
            justify-items: center;
            gap: 3px;
            min-width: 0;
            padding: 5px 2px;
            border: 0;
            background: transparent;
            color: #91a4bd;
          }

          .mobile-bottom-nav button.active {
            color: #78e5d8;
          }

          .mobile-bottom-nav button > span {
            font-size: 15px;
            line-height: 1;
          }

          .mobile-bottom-nav small {
            max-width: 100%;
            overflow: hidden;
            font-size: 8px;
            text-overflow: ellipsis;
            white-space: nowrap;
          }

          .welcome {
            padding: 19px;
          }

          .welcome-symbol {
            display: none;
          }

          .metrics {
            gap: 8px;
          }

          .metric {
            padding: 12px;
          }

          .metric-value {
            font-size: 16px;
          }

          .news-list {
            grid-template-columns: 1fr;
          }

          .journal-form {
            grid-template-columns: 1fr 1fr;
          }

          .coach-profile-metrics {
            grid-template-columns: 1fr 1fr;
          }

          .notes-field {
            grid-column: span 2;
          }

          .top-status {
            font-size: 8px;
          }

          .section-heading {
            align-items: flex-start;
            flex-direction: column;
          }

          footer {
            flex-direction: column;
          }

          footer span {
            text-align: left;
          }

          .chat-form {
            flex-direction: column;
          }

          .chat-form button {
            min-height: 42px;
          }
        }
      `}</style>
    </main>
  );
}
