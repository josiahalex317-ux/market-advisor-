
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  ColorType,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import AdvisorVoiceControl from "./AdvisorVoiceControl";
import {
  getVestMarketInterval,
  MARKET_TIMEFRAMES,
  parseVestKline,
  type Candle,
  type MarketTimeframeSeconds,
} from "../lib/market-data";
import type { PaperChartSummary } from "../lib/paper-account";
import type { PaperSignalStrategy } from "../lib/paper-signals";
import type { LocalAnalysis } from "../lib/local-intelligence";
import PositionMeasurement, { type PositionPlan } from "./PositionMeasurement";

const STRATEGY_LABELS: Record<PaperSignalStrategy, string> = {
  "ema-pullback": "EMA pullback",
  "liquidity-retest": "Liquidity retest",
  "rsi-reversal": "RSI reversal",
};
const EMPTY_KEY_LEVELS: LocalAnalysis["keyLevels"] = [];

const formatChartValue = (value: number) =>
  value.toLocaleString("en-US", { maximumFractionDigits: 6 });
const formatChartMoney = (value: number) =>
  `${value < 0 ? "-" : ""}$${formatChartValue(Math.abs(value))}`;

type Setup = {
  direction: "LONG" | "SHORT";
  stage: string;
  sweepTime?: number | null;
  bosTime?: number | null;
  bosType?: "BOS" | "CHoCH" | null;
  retestTime?: number | null;
  sweepPrice?: number;
  liquidityLevel?: number;
  structureLevel?: number;
  invalidation?: number;
  fvgTime?: number | null;
  fvg?: { low: number; high: number } | null;
  entryZone?: { low: number; high: number } | null;
  stopLoss?: number | null;
  target1?: number | null;
  target2?: number | null;
};

type ChartPoint = { time: number; price: number };
type ChartDrawing = {
  id: string;
  type: "trendline" | "horizontal" | "rectangle";
  points: ChartPoint[];
};
type DrawingTool = ChartDrawing["type"] | null;
type ChartLevelAnnotation = {
  id: string;
  label: string;
  plotTitle: string;
  price: number;
  color: string;
  lineWidth: 1 | 2;
  lineStyle: 0 | 1 | 2 | 3 | 4;
};
type IndicatorVisibility = {
  ema20: boolean;
  ema50: boolean;
  ema200: boolean;
  rsi: boolean;
  atr: boolean;
};

type ChartOverlayVisibility = {
  fvg: boolean;
  structure: boolean;
  liquidity: boolean;
  keyLevels: boolean;
};

export type MarketSnapshot = {
  market: string;
  price: number;
  updatedAt: string;
  feed: "live" | "candle snapshot";
  rsi: number | null;
  atr: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
};

type Props = {
  provider: "vest" | "coinbase" | "alpaca";
  market: string;
  timeframe: MarketTimeframeSeconds;
  onTimeframeChange: (timeframe: MarketTimeframeSeconds) => void;
  setups: Setup[];
  onMarketUpdate: (snapshot: MarketSnapshot) => void;
  onVoiceMessage: (question: string) => Promise<string | null>;
  voiceBusy: boolean;
  paperSummary: PaperChartSummary | null;
  keyLevels?: LocalAnalysis["keyLevels"];
  coachAnalysis?: LocalAnalysis;
};

type HistoricalDataQuality = {
  stale: boolean;
  ageSeconds: number | null;
  missingCandleCount: number;
  candleCount: number;
};

function isCandle(value: unknown): value is Candle {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;

  return ["time", "open", "high", "low", "close", "volume"].every(
    (key) => typeof record[key] === "number" && Number.isFinite(record[key])
  );
}

function parseHistoricalDataQuality(
  value: unknown
): HistoricalDataQuality | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const stale = record.stale;
  const rawAgeSeconds = record.ageSeconds;
  const missingCandleCount = record.missingCandleCount;
  const candleCount = record.candleCount;
  const ageSeconds =
    rawAgeSeconds === null
      ? null
      : typeof rawAgeSeconds === "number" && Number.isFinite(rawAgeSeconds)
      ? rawAgeSeconds
      : undefined;

  if (
    typeof stale !== "boolean" ||
    ageSeconds === undefined ||
    typeof missingCandleCount !== "number" ||
    typeof candleCount !== "number"
  ) {
    return null;
  }

  return {
    stale,
    ageSeconds,
    missingCandleCount,
    candleCount,
  };
}

function ema(values: number[], period: number) {
  const result: Array<number | null> = Array(values.length).fill(null);
  if (values.length < period) return result;

  const multiplier = 2 / (period + 1);
  let previous =
    values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  result[period - 1] = previous;

  for (let index = period; index < values.length; index++) {
    previous = values[index] * multiplier + previous * (1 - multiplier);
    result[index] = previous;
  }

  return result;
}

function calculateRSI(values: number[], period = 14) {
  if (values.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = values.length - period; i < values.length; i++) {
    const difference = values[i] - values[i - 1];
    if (difference > 0) gains += difference;
    else losses -= difference;
  }

  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return 100 - 100 / (1 + rs);
}

function calculateATR(candles: Candle[], period = 14) {
  if (candles.length <= period) return null;

  const ranges = candles.slice(-period).map((candle, index) => {
    const previous = candles[candles.length - period + index - 1];
    return previous
      ? Math.max(
          candle.high - candle.low,
          Math.abs(candle.high - previous.close),
          Math.abs(candle.low - previous.close)
        )
      : candle.high - candle.low;
  });

  return ranges.reduce((sum, value) => sum + value, 0) / ranges.length;
}

function isChartDrawing(value: unknown): value is ChartDrawing {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const drawing = value as Record<string, unknown>;
  if (
    typeof drawing.id !== "string" ||
    (drawing.type !== "trendline" &&
      drawing.type !== "horizontal" &&
      drawing.type !== "rectangle") ||
    !Array.isArray(drawing.points)
  ) {
    return false;
  }

  const expectedPoints = drawing.type === "horizontal" ? 1 : 2;
  return (
    drawing.points.length === expectedPoints &&
    drawing.points.every(
      (point) =>
        point &&
        typeof point === "object" &&
        typeof point.time === "number" &&
        Number.isFinite(point.time) &&
        typeof point.price === "number" &&
        Number.isFinite(point.price)
    )
  );
}

function getSetupMeasurement(setup: Setup) {
  if (
    !setup.entryZone ||
    setup.stopLoss == null ||
    setup.target1 == null ||
    setup.target2 == null
  ) {
    return null;
  }

  const entry = (setup.entryZone.low + setup.entryZone.high) / 2;
  const risk = Math.abs(entry - setup.stopLoss);
  if (entry <= 0 || !Number.isFinite(entry) || !Number.isFinite(risk) || risk <= 0) {
    return null;
  }

  const target1Distance = Math.abs(setup.target1 - entry);
  const target2Distance = Math.abs(setup.target2 - entry);
  if (
    !Number.isFinite(setup.stopLoss) ||
    !Number.isFinite(setup.target1) ||
    !Number.isFinite(setup.target2) ||
    !Number.isFinite(target1Distance) ||
    !Number.isFinite(target2Distance)
  ) {
    return null;
  }

  return {
    entry,
    stopLoss: setup.stopLoss,
    target1: setup.target1,
    target2: setup.target2,
    risk,
    riskPercent: (risk / entry) * 100,
    target1Percent: (target1Distance / entry) * 100,
    target2Percent: (target2Distance / entry) * 100,
    target1R: target1Distance / risk,
    target2R: target2Distance / risk,
  };
}

export default function MarketChart({
  provider,
  market,
  timeframe,
  onTimeframeChange,
  setups,
  onMarketUpdate,
  onVoiceMessage,
  voiceBusy,
  paperSummary,
  keyLevels = EMPTY_KEY_LEVELS,
  coachAnalysis,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const drawingToolRef = useRef<DrawingTool>(null);
  const pendingPointRef = useRef<ChartPoint | null>(null);
  const indicatorsRef = useRef<IndicatorVisibility>({
    ema20: true,
    ema50: true,
    ema200: true,
    rsi: true,
    atr: true,
  });
  const [drawingTool, setDrawingTool] = useState<DrawingTool>(null);
  const [pendingPoint, setPendingPoint] = useState<ChartPoint | null>(null);
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [loadedDrawingKey, setLoadedDrawingKey] = useState<string | null>(null);
  const [drawingRevision, setDrawingRevision] = useState(0);
  const [plotSize, setPlotSize] = useState({ width: 0, height: 390 });
  const [indicators, setIndicators] = useState<IndicatorVisibility>({
    ema20: true,
    ema50: true,
    ema200: true,
    rsi: true,
    atr: true,
  });
  const [chartOverlays, setChartOverlays] = useState<ChartOverlayVisibility>({
    fvg: true,
    structure: true,
    liquidity: true,
    keyLevels: true,
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showFullscreenDetails, setShowFullscreenDetails] = useState(false);
  const [showFullscreenCoach, setShowFullscreenCoach] = useState(false);
  const [status, setStatus] = useState("Loading candles");
  const [lastPrice, setLastPrice] = useState<number | null>(null);
  const [lastUpdated, setLastUpdated] = useState("");
  const [rsi, setRsi] = useState<number | null>(null);
  const [atr, setAtr] = useState<number | null>(null);
  const [emaReadings, setEmaReadings] = useState<Array<number | null>>([]);
  const [visibleChartLevels, setVisibleChartLevels] =
    useState<ChartLevelAnnotation[]>([]);
  const [historyQuality, setHistoryQuality] =
    useState<HistoricalDataQuality | null>(null);
  const [positionPlans, setPositionPlans] = useState<Record<"LONG" | "SHORT", PositionPlan>>({
    LONG: { entry: null, stopLoss: null, targets: [null, null, null] },
    SHORT: { entry: null, stopLoss: null, targets: [null, null, null] },
  });
  const positionPlansRef = useRef(positionPlans);
  const setupsRef = useRef(setups);
  const chartOverlaysRef = useRef(chartOverlays);
  const paperSummaryRef = useRef(paperSummary);
  const keyLevelsRef = useRef(keyLevels);
  const coachAnalysisRef = useRef(coachAnalysis);
  const refreshOverlaysRef = useRef<(() => void) | null>(null);
  const marketUpdateRef = useRef(onMarketUpdate);
  const drawingStorageKey = `ma-chart-drawings:${market}:${timeframe}`;

  const handlePositionPlansChange = useCallback((plans: Record<"LONG" | "SHORT", PositionPlan>) => {
    setPositionPlans(plans);
    positionPlansRef.current = plans;
    refreshOverlaysRef.current?.();
  }, []);

  useEffect(() => {
    setLoadedDrawingKey(null);
    setPendingPoint(null);
    pendingPointRef.current = null;
    setDrawingTool(null);
    drawingToolRef.current = null;

    try {
      const saved = localStorage.getItem(drawingStorageKey);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.every(isChartDrawing)) {
          setDrawings(parsed);
        } else {
          setDrawings([]);
        }
      } else {
        setDrawings([]);
      }
    } catch (error) {
      console.error("Could not restore chart drawings:", error);
      setDrawings([]);
    } finally {
      setLoadedDrawingKey(drawingStorageKey);
    }
  }, [drawingStorageKey]);

  useEffect(() => {
    if (loadedDrawingKey !== drawingStorageKey) return;
    try {
      localStorage.setItem(drawingStorageKey, JSON.stringify(drawings));
    } catch (error) {
      console.error("Could not save chart drawings:", error);
    }
  }, [drawingStorageKey, drawings, loadedDrawingKey]);

  useEffect(() => {
    drawingToolRef.current = drawingTool;
    pendingPointRef.current = pendingPoint;
  }, [drawingTool, pendingPoint]);

  useEffect(() => {
    indicatorsRef.current = indicators;
    refreshOverlaysRef.current?.();
  }, [indicators]);

  useEffect(() => {
    chartOverlaysRef.current = chartOverlays;
    refreshOverlaysRef.current?.();
  }, [chartOverlays]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const fullscreen = document.fullscreenElement === sectionRef.current;
      setIsFullscreen(fullscreen);
      setShowFullscreenDetails(false);
      setShowFullscreenCoach(false);
      setDrawingRevision((revision) => revision + 1);
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    marketUpdateRef.current = onMarketUpdate;
  }, [onMarketUpdate]);

  useEffect(() => {
    setupsRef.current = setups;
    refreshOverlaysRef.current?.();
  }, [setups]);

  useEffect(() => {
    paperSummaryRef.current = paperSummary;
    refreshOverlaysRef.current?.();
  }, [paperSummary]);

  useEffect(() => {
    keyLevelsRef.current = keyLevels;
    refreshOverlaysRef.current?.();
  }, [keyLevels]);

  useEffect(() => {
    coachAnalysisRef.current = coachAnalysis;
    refreshOverlaysRef.current?.();
  }, [coachAnalysis]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setHistoryQuality(null);

    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight || 390,
      layout: {
        background: { type: ColorType.Solid, color: "#0d1724" },
        textColor: "#91a4bd",
        fontFamily: "Inter, system-ui, sans-serif",
      },
      grid: {
        vertLines: { color: "#1b2b3d" },
        horzLines: { color: "#1b2b3d" },
      },
      rightPriceScale: { borderColor: "#26394d" },
      timeScale: {
        borderColor: "#26394d",
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        vertLine: { color: "#55758b", width: 1, style: 2 },
        horzLine: { color: "#55758b", width: 1, style: 2 },
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#35c99a",
      downColor: "#ef6b78",
      borderUpColor: "#35c99a",
      borderDownColor: "#ef6b78",
      wickUpColor: "#35c99a",
      wickDownColor: "#ef6b78",
    });
    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    const seriesMarkers = createSeriesMarkers(candleSeries, []);

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "",
      lastValueVisible: false,
      priceLineVisible: false,
    });

    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const ema20Series = chart.addSeries(LineSeries, {
      color: "#e6b85c",
      lineWidth: 2,
      lineStyle: 0,
      lastValueVisible: false,
      priceLineVisible: false,
    });

    const ema50Series = chart.addSeries(LineSeries, {
      color: "#5da9e9",
      lineWidth: 2,
      lineStyle: 2,
      lastValueVisible: false,
      priceLineVisible: false,
    });

    const ema200Series = chart.addSeries(LineSeries, {
      color: "#b18be8",
      lineWidth: 2,
      lineStyle: 3,
      lastValueVisible: false,
      priceLineVisible: false,
    });

    let active = true;
    let liveConnected = false;
    let candleLoadInProgress = false;
    let candles: Candle[] = [];
    let lastLiveUpdateAt = 0;
    let initialFitDone = false;
    let reconnectAttempts = 0;
    let lastSummarySentAt = 0;
    let reconnectTimeout: number | null = null;
    let socket: WebSocket | null = null;
    let liveStream: EventSource | null = null;
    let pendingCandle: Candle | null = null;
    let priceLines: Array<{ applyOptions: (options: object) => void; }> = [];
    let renderedAnnotations: ChartLevelAnnotation[] = [];

    setVisibleChartLevels([]);

    function refreshOverlays() {
      const visibleOverlays = chartOverlaysRef.current;
      const visibleIndicators = indicatorsRef.current;
      ema20Series.applyOptions({ visible: visibleIndicators.ema20 });
      ema50Series.applyOptions({ visible: visibleIndicators.ema50 });
      ema200Series.applyOptions({ visible: visibleIndicators.ema200 });

      const allSetups = setupsRef.current;
      const localKeyLevels = keyLevelsRef.current;
      const markers = allSetups.flatMap(setup => {
        const result = [];

        if (visibleOverlays.liquidity && setup.sweepTime != null) result.push({
          time: setup.sweepTime as UTCTimestamp,
          position: setup.direction === "LONG" ? "belowBar" as const : "aboveBar" as const,
          color: "#e6b85c",
          shape: setup.direction === "LONG" ? "arrowUp" as const : "arrowDown" as const,
          text: `${setup.direction} SWEEP`,
        });

        if (visibleOverlays.structure && setup.bosTime != null) result.push({
          time: setup.bosTime as UTCTimestamp,
          position: setup.direction === "LONG" ? "belowBar" as const : "aboveBar" as const,
          color: "#5da9e9",
          shape: "circle" as const,
          text: setup.bosType ?? "BOS",
        });

        if (visibleOverlays.fvg && setup.retestTime != null) result.push({
          time: setup.retestTime as UTCTimestamp,
          position: setup.direction === "LONG" ? "belowBar" as const : "aboveBar" as const,
          color: "#35c99a",
          shape: "circle" as const,
          text: "RETEST",
        });

        return result;
      }).filter(marker => candles.some(c => c.time === marker.time))
        .sort((a, b) => Number(a.time) - Number(b.time));

      if (visibleOverlays.structure) {
        const swingPoints = coachAnalysisRef.current?.marketStructure.swingPoints ?? [];
        for (const point of swingPoints) {
          if (!candles.some((candle) => candle.time === point.time)) continue;
          markers.push({
            time: point.time as UTCTimestamp,
            position: point.label === "HH" || point.label === "LH" || point.label === "EQH"
              ? "aboveBar" as const
              : "belowBar" as const,
            color: point.label === "HH" || point.label === "HL"
              ? "#35c99a"
              : point.label === "LH" || point.label === "LL"
              ? "#ef6b78"
              : "#e6b85c",
            shape: "circle" as const,
            text: point.label,
          });
        }
        markers.sort((left, right) => Number(left.time) - Number(right.time));
      }

      seriesMarkers.setMarkers(markers);

      const annotations: ChartLevelAnnotation[] = [];
      const addAnnotation = (annotation: ChartLevelAnnotation) => {
        if (!Number.isFinite(annotation.price) || annotation.price <= 0) return;
        const duplicate = annotations.find((item) => item.price === annotation.price);
        if (duplicate) {
          duplicate.label = `${duplicate.label} / ${annotation.label}`;
          return;
        }
        annotations.push(annotation);
      };

      for (const setup of allSetups) {
        const direction = setup.direction === "LONG" ? "LONG" : "SHORT";
        if (visibleOverlays.liquidity && setup.liquidityLevel !== undefined) {
          addAnnotation({
            id: `${direction}-liquidity`,
            label: `${direction} liquidity`,
            plotTitle: `${direction === "LONG" ? "L" : "S"} liquidity`,
            price: setup.liquidityLevel,
            color: "#e6b85c",
            lineWidth: 1,
            lineStyle: 3,
          });
        }
        if (visibleOverlays.structure && setup.structureLevel !== undefined) {
          addAnnotation({
            id: `${direction}-structure`,
            label: `${direction} ${setup.bosType ?? "BOS"} close`,
            plotTitle: `${direction === "LONG" ? "L" : "S"} ${setup.bosType ?? "BOS"}`,
            price: setup.structureLevel,
            color: "#5da9e9",
            lineWidth: 1,
            lineStyle: 3,
          });
        }
      }

      const referenceLevels = localKeyLevels.filter((level) => {
        if (level.kind === "setup" || !Number.isFinite(level.price) || level.price <= 0) {
          return false;
        }
        const isLiquidity = /external|internal|equal highs|equal lows/i.test(level.label);
        return isLiquidity ? visibleOverlays.liquidity : visibleOverlays.keyLevels;
      });
      for (const level of referenceLevels) {
        const color = /support/i.test(level.label)
          ? "#35c99a"
          : /resistance/i.test(level.label)
          ? "#ef6b78"
          : /internal/i.test(level.label)
          ? "#5da9e9"
          : /equilibrium/i.test(level.label)
          ? "#b18be8"
          : /equal|external/i.test(level.label)
          ? "#e6b85c"
          : "#91a4bd";
        addAnnotation({
          id: `reference-${level.label}`,
          label: level.label,
          plotTitle: level.label
            .replace("Previous day", "Prev day")
            .replace("Current day", "Today"),
          price: level.price,
          color,
          lineWidth: 1,
          lineStyle: 2,
        });
      }

      for (const position of paperSummaryRef.current?.positions ?? []) {
        if (position.market !== market) continue;
        const color = position.direction === "LONG" ? "#35c99a" : "#ef6b78";
        const prefix = `PAPER ${position.direction} ${STRATEGY_LABELS[position.strategy]}`;
        for (const [label, price, lineStyle] of [
          ["ENTRY", position.entry, 0],
          ["STOP", position.stopLoss, 2],
          ["TARGET", position.targetPrice, 3],
        ] as const) {
          addAnnotation({
            id: `paper-${position.id}-${label.toLowerCase()}`,
            label: `${prefix} ${label}`,
            plotTitle: `Bot ${position.direction === "LONG" ? "L" : "S"} ${label.toLowerCase()}`,
            price,
            color,
            lineWidth: label === "ENTRY" ? 2 : 1,
            lineStyle,
          });
        }
      }

      const annotationsUnchanged =
        renderedAnnotations.length === annotations.length &&
        annotations.every((annotation, index) => {
          const previous = renderedAnnotations[index];
          return previous.id === annotation.id &&
            previous.label === annotation.label &&
            previous.plotTitle === annotation.plotTitle &&
            previous.price === annotation.price &&
            previous.color === annotation.color &&
            previous.lineWidth === annotation.lineWidth &&
            previous.lineStyle === annotation.lineStyle;
        });
      if (annotationsUnchanged) return;

      for (const line of priceLines) {
        candleSeries.removePriceLine(line as never);
      }
      priceLines = annotations.map((annotation) =>
        candleSeries.createPriceLine({
          price: annotation.price,
          color: annotation.color,
          lineWidth: annotation.lineWidth,
          lineStyle: annotation.lineStyle,
          axisLabelVisible: true,
          title: annotation.plotTitle,
        })
      );
      renderedAnnotations = annotations;
      setVisibleChartLevels(annotations);
    }

    refreshOverlaysRef.current = refreshOverlays;

    const visibleRangeChanged = () => {
      setDrawingRevision((revision) => revision + 1);
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(visibleRangeChanged);

    function updateLiveIndicators() {
      const latest = candles[candles.length - 1];
      if (!latest) return;

      const closes = candles.map(candle => candle.close);
      const e20 = ema(closes, 20);
      const e50 = ema(closes, 50);
      const e200 = ema(closes, 200);
      const time = latest.time as UTCTimestamp;
      const ema20Value = e20[e20.length - 1];
      const ema50Value = e50[e50.length - 1];
      const ema200Value = e200[e200.length - 1];

      if (ema20Value !== null) {
        ema20Series.update({ time, value: ema20Value });
      }
      if (ema50Value !== null) {
        ema50Series.update({ time, value: ema50Value });
      }
      if (ema200Value !== null) {
        ema200Series.update({ time, value: ema200Value });
      }
      setRsi(calculateRSI(closes));
      setAtr(calculateATR(candles));
      setEmaReadings([
        e20[e20.length - 1],
        e50[e50.length - 1],
        e200[e200.length - 1],
      ]);
    }

    function publishMarketSnapshot(feed: MarketSnapshot["feed"]) {
      if (provider !== "vest") return;
      const latest = candles[candles.length - 1];
      if (!latest) return;

      const closes = candles.map(candle => candle.close);
      const e20 = ema(closes, 20);
      const e50 = ema(closes, 50);
      const e200 = ema(closes, 200);

      marketUpdateRef.current({
        market,
        price: latest.close,
        updatedAt: new Date().toISOString(),
        feed,
        rsi: calculateRSI(closes),
        atr: calculateATR(candles),
        ema20: e20[e20.length - 1],
        ema50: e50[e50.length - 1],
        ema200: e200[e200.length - 1],
      });
    }

    function updateFromCandle(updated: Candle) {
      const latest = candles[candles.length - 1];

      if (!latest) {
        pendingCandle = updated;
        return;
      }

      if (updated.time < latest.time) return;
      if (updated.time === latest.time) {
        candles[candles.length - 1] = updated;
      } else {
        candles.push(updated);
      }

      const time = updated.time as UTCTimestamp;
      candleSeries.update({
        time,
        open: updated.open,
        high: updated.high,
        low: updated.low,
        close: updated.close,
      });
      volumeSeries.update({
        time,
        value: updated.volume,
        color: updated.close >= updated.open
          ? "rgba(53,201,154,0.35)"
          : "rgba(239,107,120,0.35)",
      });

      lastLiveUpdateAt = Date.now();
      setLastPrice(updated.close);
      setLastUpdated(new Date().toLocaleTimeString());
      updateLiveIndicators();
      if (lastLiveUpdateAt - lastSummarySentAt >= 1500) {
        lastSummarySentAt = lastLiveUpdateAt;
        publishMarketSnapshot("live");
      }
    }

    function updateFromLiveTrade(
      time: number,
      price: number,
      volume: number
    ) {
      if (
        !Number.isSafeInteger(time) ||
        !Number.isFinite(price) ||
        price <= 0 ||
        !Number.isFinite(volume) ||
        volume < 0
      ) return;

      const bucket = Math.floor(time / timeframe) * timeframe;
      const latest = pendingCandle ?? candles.at(-1);
      if (latest && bucket < latest.time) return;
      if (!latest || bucket > latest.time) {
        updateFromCandle({
          time: bucket,
          open: price,
          high: price,
          low: price,
          close: price,
          volume,
        });
        return;
      }

      updateFromCandle({
        time: bucket,
        open: latest.open,
        high: Math.max(latest.high, price),
        low: Math.min(latest.low, price),
        close: price,
        volume: latest.volume + volume,
      });
    }

    function scheduleReconnect() {
      if (!active || reconnectTimeout !== null) return;

      const delay = Math.min(1000 * 2 ** reconnectAttempts, 30000);
      reconnectAttempts += 1;
      reconnectTimeout = window.setTimeout(() => {
        reconnectTimeout = null;
        connectLiveFeed();
      }, delay);
    }

    function connectCoinbaseFeed() {
      if (!active) return;
      setStatus(`Connecting to Coinbase ${market} live feed`);

      let connection: WebSocket;
      try {
        connection = new WebSocket("wss://ws-feed.exchange.coinbase.com");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Coinbase live feed unavailable");
        scheduleReconnect();
        return;
      }

      socket = connection;
      connection.onopen = () => {
        if (!active) return;
        reconnectAttempts = 0;
        connection.send(JSON.stringify({
          type: "subscribe",
          product_ids: [market],
          channels: ["ticker"],
        }));
        setStatus(`Connected · subscribing to Coinbase ${market}`);
      };
      connection.onmessage = (event) => {
        if (!active) return;
        let frame: unknown;
        try {
          frame = JSON.parse(String(event.data));
        } catch {
          console.warn("Ignoring malformed Coinbase ticker frame.");
          return;
        }
        if (!frame || typeof frame !== "object" || Array.isArray(frame)) return;
        const ticker = frame as Record<string, unknown>;
        if (ticker.type !== "ticker" || ticker.product_id !== market) return;
        const timestamp = typeof ticker.time === "string"
          ? Math.floor(Date.parse(ticker.time) / 1000)
          : NaN;
        const price = Number(ticker.price);
        const rawSize = Number(ticker.last_size);
        const size = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 0;
        if (!Number.isSafeInteger(timestamp) || !Number.isFinite(price) || price <= 0) return;

        liveConnected = true;
        setStatus(`Live · Coinbase ${market} ticker`);
        updateFromLiveTrade(timestamp, price, size);
      };
      connection.onerror = () => {
        if (active) setStatus("Coinbase live feed error · reconnecting");
      };
      connection.onclose = () => {
        liveConnected = false;
        if (!active) return;
        setStatus("Coinbase live feed disconnected · reconnecting");
        scheduleReconnect();
      };
    }

    function connectAlpacaFeed() {
      if (!active) return;
      setStatus(`Connecting to Alpaca IEX ${market} live feed`);

      try {
        liveStream = new EventSource(
          `/api/market/alpaca-stream?symbol=${encodeURIComponent(market)}`
        );
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Alpaca live feed unavailable");
        return;
      }

      liveStream.onmessage = (event) => {
        if (!active) return;
        let frame: unknown;
        try {
          frame = JSON.parse(event.data);
        } catch {
          console.warn("Ignoring malformed Alpaca stock stream event.");
          return;
        }
        if (!frame || typeof frame !== "object" || Array.isArray(frame)) return;
        const message = frame as Record<string, unknown>;
        if (message.kind === "status" && typeof message.message === "string") {
          liveConnected = message.message.includes("live trades connected");
          setStatus(message.message);
        } else if (message.kind === "error" && typeof message.message === "string") {
          liveConnected = false;
          setStatus(message.message);
        } else if (
          message.kind === "trade" &&
          message.symbol === market &&
          typeof message.time === "string"
        ) {
          const timestamp = Math.floor(Date.parse(message.time) / 1000);
          const price = Number(message.price);
          const size = Number(message.size);
          if (!Number.isSafeInteger(timestamp)) return;
          liveConnected = true;
          updateFromLiveTrade(timestamp, price, size);
        }
      };
      liveStream.onerror = () => {
        liveConnected = false;
        if (active) setStatus("Alpaca IEX feed interrupted · reconnecting");
      };
    }

    function connectLiveFeed() {
      if (!active) return;
      if (provider === "coinbase") {
        connectCoinbaseFeed();
        return;
      }
      if (provider === "alpaca") {
        connectAlpacaFeed();
        return;
      }

      setStatus("Connecting to Vest Markets live feed");

      let connection: WebSocket;
      try {
        connection = new WebSocket("wss://ws.hz.vestmarkets.com/ws");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Live feed unavailable");
        scheduleReconnect();
        return;
      }

      socket = connection;
      connection.onopen = () => {
        if (!active) return;
        reconnectAttempts = 0;
        setStatus("Connected · subscribing to Vest Markets");
        const channel = `${market}@kline_${getVestMarketInterval(timeframe)}`;
        connection.send(JSON.stringify({
          method: "SUBSCRIBE",
          params: [channel],
          id: Date.now(),
        }));
      };

      connection.onmessage = event => {
        if (!active) return;

        try {
          const message = JSON.parse(String(event.data)) as {
            channel?: string;
            data?: { previous?: unknown; current?: unknown };
            subscription_outcomes?: Array<{
              requested?: string;
              status?: string;
              reason?: string;
            }>;
          };

          const channel = `${market}@kline_${getVestMarketInterval(timeframe)}`;
          const outcome = message.subscription_outcomes?.find(
            item => item.requested === channel
          );
          if (outcome) {
            liveConnected = outcome.status === "registered";
            setStatus(liveConnected
              ? "Live · Vest Markets kline feed"
              : `Vest Markets subscription failed${outcome.reason ? ` · ${outcome.reason}` : ""}`);
          }

          if (message.channel === channel && message.data?.current) {
            for (const row of [message.data.previous, message.data.current]) {
              const candle = parseVestKline(row);
              if (!candle) {
                if (row === message.data.current) {
                  throw new Error("Vest Markets sent an invalid live candle.");
                }
                continue;
              }
              liveConnected = true;
              setStatus("Live · Vest Markets kline feed");
              updateFromCandle(candle);
            }
          }
        } catch (error) {
          setStatus(error instanceof Error
            ? error.message
            : "Received invalid live-feed data");
        }
      };

      connection.onerror = () => {
        if (active) setStatus("Live feed error · reconnecting");
      };

      connection.onclose = () => {
        liveConnected = false;
        if (!active) return;
        setStatus("Live feed disconnected · reconnecting");
        scheduleReconnect();
      };
    }

    async function loadCandles() {
      if (!active || candleLoadInProgress) return;
      candleLoadInProgress = true;
      try {
        const historyUrl = provider === "vest"
          ? `/api/market/candles?product=${encodeURIComponent(market)}&granularity=${timeframe}`
          : provider === "coinbase"
            ? `/api/market/coinbase-candles?product=${encodeURIComponent(market)}&granularity=${timeframe}`
            : `/api/market/alpaca-candles?symbol=${encodeURIComponent(market)}&granularity=${timeframe}`;
        const response = await fetch(
          historyUrl,
          { cache: "no-store" }
        );

        const data: unknown = await response.json();
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          throw new Error("Candle provider returned an invalid response.");
        }

        const payload = data as Record<string, unknown>;
        if (!response.ok) {
          throw new Error(
            typeof payload.error === "string"
              ? payload.error
              : "Candle request failed."
          );
        }
        if (!active) return;
        setHistoryQuality(parseHistoricalDataQuality(payload.dataQuality));

        if (!Array.isArray(payload.candles)) {
          throw new Error("No candle history was returned.");
        }

        const valid = payload.candles
          .filter(isCandle)
          .sort((a, b) => a.time - b.time);

        if (!valid.length) throw new Error("No valid candle data returned.");

        const latestLive = candles[candles.length - 1];
        const latestRest = valid[valid.length - 1];
        if (latestLive && latestLive.time > latestRest.time) {
          valid.push(latestLive);
        } else if (latestLive && latestLive.time === latestRest.time) {
          valid[valid.length - 1] = {
            ...latestRest,
            high: Math.max(latestRest.high, latestLive.high),
            low: Math.min(latestRest.low, latestLive.low),
            close: latestLive.close,
            volume: Math.max(latestRest.volume, latestLive.volume),
          };
        }

        candles = valid;
        const times = valid.map(c => c.time as UTCTimestamp);
        const closes = valid.map(c => c.close);

        candleSeries.setData(valid.map(c => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })));

        volumeSeries.setData(valid.map(c => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open
            ? "rgba(53,201,154,0.35)"
            : "rgba(239,107,120,0.35)",
        })));

        const e20 = ema(closes, 20);
        const e50 = ema(closes, 50);
        const e200 = ema(closes, 200);

        ema20Series.setData(e20.flatMap((value, i) =>
          value === null ? [] : [{ time: times[i], value }]
        ));
        ema50Series.setData(e50.flatMap((value, i) =>
          value === null ? [] : [{ time: times[i], value }]
        ));
        ema200Series.setData(e200.flatMap((value, i) =>
          value === null ? [] : [{ time: times[i], value }]
        ));

        const latest = valid[valid.length - 1];
        setLastPrice(latest.close);
        setRsi(calculateRSI(closes));
        setAtr(calculateATR(valid));
        setEmaReadings([
          e20[e20.length - 1],
          e50[e50.length - 1],
          e200[e200.length - 1],
        ]);

        refreshOverlays();

        if (pendingCandle) {
          const candle = pendingCandle;
          pendingCandle = null;
          lastSummarySentAt = Date.now();
          updateFromCandle(candle);
        }

        setLastUpdated(new Date().toLocaleTimeString());
        publishMarketSnapshot(liveConnected ? "live" : "candle snapshot");
        if (!liveConnected) {
          const providerName = provider === "vest"
            ? "Vest Markets"
            : provider === "coinbase"
              ? "Coinbase"
              : "Alpaca IEX";
          setStatus(`History loaded · connecting ${providerName} live feed`);
        }
        if (!initialFitDone) {
          chart.timeScale().fitContent();
          initialFitDone = true;
        }
      } catch (error) {
        if (active) {
          const message = error instanceof Error ? error.message : "Candle feed unavailable";
          setStatus(liveConnected ? `Live feed active · ${message}` : message);
        }
      } finally {
        candleLoadInProgress = false;
      }
    }

    connectLiveFeed();
    void loadCandles();
    const interval = setInterval(loadCandles, 60000);

    const observer = new ResizeObserver(entries => {
      if (!active) return;
      const { width, height } = entries[0]?.contentRect ?? {
        width: container.clientWidth,
        height: container.clientHeight,
      };
      if (width && height) {
        chart.applyOptions({ width, height });
        setPlotSize({ width, height });
        setDrawingRevision((revision) => revision + 1);
      }
    });

    observer.observe(container);

    return () => {
      active = false;
      clearInterval(interval);
      if (reconnectTimeout !== null) window.clearTimeout(reconnectTimeout);
      socket?.close();
      liveStream?.close();
      refreshOverlaysRef.current = null;
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(visibleRangeChanged);
      chartRef.current = null;
      candleSeriesRef.current = null;
      observer.disconnect();
      chart.remove();
    };
  }, [market, provider, timeframe]);

  async function toggleFullscreen() {
    const section = sectionRef.current;
    if (!section) return;

    try {
      if (document.fullscreenElement === section) {
        await document.exitFullscreen();
      } else {
        await section.requestFullscreen();
      }
    } catch (error) {
      setStatus(
        error instanceof Error
          ? `Fullscreen unavailable · ${error.message}`
          : "Fullscreen unavailable"
      );
    }
  }

  function selectDrawingTool(tool: Exclude<DrawingTool, null>) {
    const nextTool = drawingTool === tool ? null : tool;
    setDrawingTool(nextTool);
    setPendingPoint(null);
    pendingPointRef.current = null;
  }

  function recordDrawingPoint(x: number, y: number) {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const tool = drawingToolRef.current;
    if (!chart || !series || !tool) return;

    const time = chart.timeScale().coordinateToTime(x);
    const price = series.coordinateToPrice(y);
    if (typeof time !== "number" || price === null || !Number.isFinite(price)) {
      return;
    }

    const point = { time, price };
    if (tool === "horizontal") {
      setDrawings((current) => [
        ...current,
        { id: `${Date.now()}-${current.length}`, type: tool, points: [point] },
      ]);
      return;
    }

    const firstPoint = pendingPointRef.current;
    if (!firstPoint) {
      pendingPointRef.current = point;
      setPendingPoint(point);
      return;
    }

    setDrawings((current) => [
      ...current,
      {
        id: `${Date.now()}-${current.length}`,
        type: tool,
        points: [firstPoint, point],
      },
    ]);
    pendingPointRef.current = null;
    setPendingPoint(null);
  }

  function handleDrawingPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!drawingToolRef.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleDrawingPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!drawingToolRef.current) return;
    event.preventDefault();
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds) return;
    recordDrawingPoint(event.clientX - bounds.left, event.clientY - bounds.top);
  }

  function toggleIndicator(indicator: keyof IndicatorVisibility) {
    setIndicators((current) => ({
      ...current,
      [indicator]: !current[indicator],
    }));
  }

  function toggleChartOverlay(overlay: keyof ChartOverlayVisibility) {
    setChartOverlays((current) => ({
      ...current,
      [overlay]: !current[overlay],
    }));
  }

  const trend = emaReadings.length === 3 &&
      emaReadings.every((value): value is number => value !== null)
    ? emaReadings[0] > emaReadings[1] && emaReadings[1] > emaReadings[2]
      ? "Bullish EMA alignment"
      : emaReadings[0] < emaReadings[1] && emaReadings[1] < emaReadings[2]
      ? "Bearish EMA alignment"
      : "Mixed EMA alignment"
    : emaReadings.length === 3
    ? "Not enough history for EMA 200"
    : "Calculating trend";
  const historyStatus = historyQuality
    ? `History ${historyQuality.candleCount} bars${
        historyQuality.stale ? " · stale" : ""
      }${
        historyQuality.missingCandleCount
          ? ` · ${historyQuality.missingCandleCount} missing`
          : ""
      }`
    : "Checking history";

  const drawingCoordinates = (drawing: ChartDrawing) => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series) return null;

    const coordinates: Array<{ x: number; y: number }> = [];
    for (const point of drawing.points) {
      const x = chart.timeScale().timeToCoordinate(point.time as UTCTimestamp);
      const y = series.priceToCoordinate(point.price);
      if (x === null || y === null) return null;
      coordinates.push({ x, y });
    }
    return coordinates;
  };
  const drawingElements = drawings.flatMap((drawing) => {
    const coordinates = drawingCoordinates(drawing);
    if (!coordinates) return [];

    if (drawing.type === "horizontal") {
      return [
        <g key={drawing.id}>
          <line
            x1="0"
            y1={coordinates[0].y}
            x2={plotSize.width}
            y2={coordinates[0].y}
            className="user-drawing"
          />
          <text
            x="9"
            y={Math.max(14, coordinates[0].y - 6)}
            className="drawing-label"
          >
            PRICE LINE {formatChartValue(drawing.points[0].price)}
          </text>
        </g>,
      ];
    }
    if (drawing.type === "trendline") {
      return [
        <g key={drawing.id}>
          <line
            x1={coordinates[0].x}
            y1={coordinates[0].y}
            x2={coordinates[1].x}
            y2={coordinates[1].y}
            className="user-drawing"
          />
          <text
            x={(coordinates[0].x + coordinates[1].x) / 2}
            y={Math.max(14, (coordinates[0].y + coordinates[1].y) / 2 - 6)}
            className="drawing-label"
          >
            TRENDLINE {formatChartValue(drawing.points[0].price)} - {formatChartValue(drawing.points[1].price)}
          </text>
        </g>,
      ];
    }

    const left = Math.min(coordinates[0].x, coordinates[1].x);
    const top = Math.min(coordinates[0].y, coordinates[1].y);
    const high = Math.max(drawing.points[0].price, drawing.points[1].price);
    const low = Math.min(drawing.points[0].price, drawing.points[1].price);
    return [
      <g key={drawing.id}>
        <rect
          x={left}
          y={top}
          width={Math.abs(coordinates[1].x - coordinates[0].x)}
          height={Math.abs(coordinates[1].y - coordinates[0].y)}
          className="user-drawing-area"
        />
        <text
          x={left + 4}
          y={Math.max(14, top - 6)}
          className="drawing-label"
        >
          PRICE ZONE {formatChartValue(low)} - {formatChartValue(high)}
        </text>
      </g>,
    ];
  });
  const setupMeasurementRegions = setups.flatMap((setup, index) => {
    const series = candleSeriesRef.current;
    const plan = positionPlans[setup.direction];
    const target = plan.targets[1] ?? plan.targets[0] ?? plan.targets[2];
    if (!series || plan.entry === null || plan.stopLoss === null || target === null) return [];
    const entryY = series.priceToCoordinate(plan.entry);
    const stopY = series.priceToCoordinate(plan.stopLoss);
    const targetY = series.priceToCoordinate(target);
    if (entryY === null || stopY === null || targetY === null) return [];

    const width = Math.min(132, Math.max(74, plotSize.width - 24));
    const x = Math.max(12, plotSize.width - width - 12 - index * 8);
    const riskTop = Math.min(entryY, stopY);
    const rewardTop = Math.min(entryY, targetY);
    const riskHeight = Math.max(1, Math.abs(stopY - entryY));
    const rewardHeight = Math.max(1, Math.abs(targetY - entryY));
    const directionClass = setup.direction === "LONG" ? "long" : "short";
    return [
      <g key={`${setup.direction}-risk-reward`} className={`position-region ${directionClass}`}>
        <rect x={x} y={riskTop} width={width} height={riskHeight} className="risk-region" />
        <rect x={x} y={rewardTop} width={width} height={rewardHeight} className="reward-region" />
        <text x={x + 4} y={entryY - 5}>{setup.direction} · ENTRY</text>
        <text x={x + 4} y={riskTop + Math.min(riskHeight - 2, 13)}>RISK</text>
        <text x={x + 4} y={rewardTop + Math.min(rewardHeight - 2, 13)}>REWARD · 2R</text>
      </g>,
    ];
  });
  const setupFvgRegions = chartOverlays.fvg
    ? setups.flatMap((setup) => {
        const chart = chartRef.current;
        const series = candleSeriesRef.current;
        if (
          !chart ||
          !series ||
          !setup.fvg ||
          setup.fvgTime == null
        ) {
          return [];
        }

        const formationX = chart.timeScale().timeToCoordinate(setup.fvgTime as UTCTimestamp);
        const highY = series.priceToCoordinate(setup.fvg.high);
        const lowY = series.priceToCoordinate(setup.fvg.low);
        if (highY === null || lowY === null || plotSize.width <= 0) {
          return [];
        }

        const x = formationX === null ? 0 : Math.max(0, formationX);
        if (plotSize.width <= x) return [];
        const y = Math.min(highY, lowY);
        const width = Math.max(1, plotSize.width - x);
        const height = Math.max(1, Math.abs(lowY - highY));
        const side = setup.direction === "LONG" ? "long" : "short";
        const label = formationX === null
          ? `${setup.direction} FVG · FORMATION OFFSCREEN`
          : `${setup.direction} FVG · ${formatChartValue(setup.fvg.low)}–${formatChartValue(setup.fvg.high)}`;
        return [
          <g key={`${setup.direction}-automatic-fvg`} className={`automatic-fvg ${side}`}>
            <title>{label}</title>
            <rect x={x} y={y} width={width} height={height} rx="2" />
            <text x={x + 5} y={Math.max(11, y + 11)}>{label}</text>
          </g>,
        ];
      })
    : [];
  const marketValueZones = (() => {
    const structure = coachAnalysis?.marketStructure;
    const series = candleSeriesRef.current;
    if (
      !chartOverlays.keyLevels ||
      !structure ||
      !series ||
      structure.externalLiquidityHigh === null ||
      structure.externalLiquidityLow === null ||
      structure.equilibrium === null
    ) {
      return null;
    }
    const highY = series.priceToCoordinate(structure.externalLiquidityHigh);
    const lowY = series.priceToCoordinate(structure.externalLiquidityLow);
    const equilibriumY = series.priceToCoordinate(structure.equilibrium);
    if (highY === null || lowY === null || equilibriumY === null) return null;

    const premiumY = Math.min(highY, equilibriumY);
    const premiumHeight = Math.abs(equilibriumY - highY);
    const discountY = Math.min(equilibriumY, lowY);
    const discountHeight = Math.abs(lowY - equilibriumY);
    return (
      <g className="market-value-zones">
        <rect x="0" y={premiumY} width={plotSize.width} height={premiumHeight} className="premium-zone" />
        <rect x="0" y={discountY} width={plotSize.width} height={discountHeight} className="discount-zone" />
        <text x="8" y={Math.max(12, premiumY + 12)}>PREMIUM · 50 CLOSED CANDLES</text>
        <text x="8" y={Math.max(12, discountY + discountHeight - 5)}>DISCOUNT · 50 CLOSED CANDLES</text>
      </g>
    );
  })();
  const pendingCoordinates = pendingPoint
    ? drawingCoordinates({ id: "pending", type: "horizontal", points: [pendingPoint] })
    : null;

  return (
    <section
      ref={sectionRef}
      className={`market-chart${isFullscreen && !showFullscreenDetails ? " chart-focus-mode" : ""}`}
    >
      <div className="market-chart-toolbar">
        <div className="market-chart-info">
          <div className="market-chart-label">LIVE MARKET CHART · {market}</div>
          <div className="market-chart-price">
            {lastPrice === null ? "—" : `$${lastPrice.toLocaleString("en-US", { maximumFractionDigits: 6 })}`}
          </div>
          <div className="market-chart-status">{status}</div>
        </div>

        <div className="market-chart-actions">
          <AdvisorVoiceControl
            disabled={voiceBusy}
            onSend={onVoiceMessage}
          />
          <button
            type="button"
            className="chart-action"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? "Exit fullscreen chart" : "Fullscreen chart"}
          >
            {isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          </button>
          {isFullscreen && (
            <button
              type="button"
              className="chart-action"
              onClick={() => setShowFullscreenDetails((visible) => !visible)}
              aria-pressed={showFullscreenDetails}
            >
              {showFullscreenDetails ? "Chart only" : "Show controls"}
            </button>
          )}
          {isFullscreen && !showFullscreenDetails && (
            <button
              type="button"
              className={`chart-action ${showFullscreenCoach ? "active-tool" : ""}`}
              onClick={() => setShowFullscreenCoach((visible) => !visible)}
              aria-expanded={showFullscreenCoach}
            >
              {showFullscreenCoach ? "Hide coach" : "Coach"}
            </button>
          )}
        </div>
      </div>

      {isFullscreen && !showFullscreenDetails && showFullscreenCoach && (
        <aside className="fullscreen-coach" aria-label="Compact live market coach" aria-live="polite">
          <div className="fullscreen-coach-heading">
            <strong>LIVE COACH · {market}</strong>
            <span>{coachAnalysis?.direction ?? "Waiting for data"}</span>
          </div>
          <div className="fullscreen-coach-section">
            <small>WHAT JUST HAPPENED</small>
            <p>{coachAnalysis?.whatHappened ?? "No confirmed scanner analysis is available."}</p>
          </div>
          <div className="fullscreen-coach-section">
            <small>WHAT TO WAIT FOR</small>
            <p>{coachAnalysis?.whatToWaitFor ?? "Wait for confirmed candle data."}</p>
          </div>
          {coachAnalysis?.setupQuality.map((setup) => {
            const missing = setup.components
              .filter((component) => component.mandatory && !component.passed)
              .map((component) => component.label);
            return (
              <div className="fullscreen-coach-setup" key={setup.direction}>
                <strong>{setup.direction} · {setup.score}/100 · {setup.decision}</strong>
                <span>{missing.length ? `Missing: ${missing.join(", ")}` : "Mandatory checks confirmed; review manually."}</span>
              </div>
            );
          })}
          <small className="fullscreen-coach-foot">
            Confirmed {coachAnalysis?.latestClosedTime == null
              ? "candle time unavailable"
              : new Date(coachAnalysis.latestClosedTime * 1000).toISOString()}
          </small>
        </aside>
      )}

      <div className="market-chart-timeframes">
        {MARKET_TIMEFRAMES.map(item => (
          <button
            key={item.seconds}
            type="button"
            className={timeframe === item.seconds ? "selected" : ""}
            onClick={() => onTimeframeChange(item.seconds)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {paperSummary && (
        <div className="paper-chart-summary">
          <div className="paper-chart-metrics">
            <span>
              <small>PAPER EQUITY</small>
              <strong>{formatChartMoney(paperSummary.equity)}</strong>
            </span>
            <span>
              <small>BOT P&amp;L · ALL TIME</small>
              <strong className={paperSummary.realizedPnl + paperSummary.openPnl >= 0 ? "long-color" : "short-color"}>
                {paperSummary.realizedPnl + paperSummary.openPnl >= 0 ? "+" : ""}
                {formatChartMoney(paperSummary.realizedPnl + paperSummary.openPnl)}
              </strong>
            </span>
            <span>
              <small>OPEN POSITIONS</small>
              <strong>{paperSummary.openPositions}</strong>
            </span>
            <span className={paperSummary.autoTrading ? "bot-running" : "bot-stopped"}>
              {paperSummary.autoTrading ? "AUTO PAPER ON" : "AUTO PAPER PAUSED"}
            </span>
          </div>
          <div className="paper-chart-strategies">
            {paperSummary.strategies.map((strategy) => {
              const label = STRATEGY_LABELS[strategy.strategy];
              return (
                <span key={strategy.strategy}>
                  {label}
                  {strategy.trades ? (
                    <strong className={strategy.pnl >= 0 ? "long-color" : "short-color"}>
                      {strategy.pnl >= 0 ? "PROFIT " : "LOSS "}
                      {strategy.pnl >= 0 ? "+" : ""}{formatChartMoney(strategy.pnl)} ·{" "}
                      {strategy.wins}W/{strategy.losses}L
                    </strong>
                  ) : (
                    <strong className="no-results">No closed trades</strong>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      )}

      <div className="chart-tools" aria-label="Chart indicators and drawing tools">
        <span className="tool-group-label">INDICATORS</span>
        {([
          ["ema20", "EMA 20"],
          ["ema50", "EMA 50"],
          ["ema200", "EMA 200"],
          ["rsi", "RSI 14"],
          ["atr", "ATR 14"],
        ] as const).map(([indicator, label]) => (
          <button
            key={indicator}
            type="button"
            className={`chart-action ${indicators[indicator] ? "active-tool" : ""}`}
            onClick={() => toggleIndicator(indicator)}
            aria-pressed={indicators[indicator]}
          >
            {label}
          </button>
        ))}
        <span className="tool-separator" />
        <span className="tool-group-label">COACH OVERLAYS</span>
        {([
          ["fvg", "FVG"],
          ["structure", "BOS / CHoCH + swings"],
          ["liquidity", "Liquidity"],
          ["keyLevels", "Key levels"],
        ] as const).map(([overlay, label]) => (
          <button
            key={overlay}
            type="button"
            className={`chart-action ${chartOverlays[overlay] ? "active-tool" : ""}`}
            onClick={() => toggleChartOverlay(overlay)}
            aria-pressed={chartOverlays[overlay]}
            title={`${chartOverlays[overlay] ? "Hide" : "Show"} ${label} on the chart`}
          >
            {label}
          </button>
        ))}
        <span className="tool-separator" />
        <span className="tool-group-label">DRAW</span>
        {([
          ["trendline", "Trend line"],
          ["horizontal", "Price line"],
          ["rectangle", "Rectangle"],
        ] as const).map(([tool, label]) => (
          <button
            key={tool}
            type="button"
            className={`chart-action ${drawingTool === tool ? "active-tool" : ""}`}
            onClick={() => selectDrawingTool(tool)}
            aria-pressed={drawingTool === tool}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="chart-action"
          onClick={() => setDrawings([])}
          disabled={drawings.length === 0}
        >
          Clear drawings
        </button>
        {drawingTool && (
          <span className="drawing-hint">
            {pendingPoint ? "Click a second point to finish" : "Click the chart to draw"}
          </span>
        )}
      </div>
      <div className="indicator-guide">
        EMA lines track trend. RSI and ATR are readouts below, not extra price lines.
        Automated levels show names and exact prices in the chart key; your drawings label themselves.
        Live prices update from the selected provider; candle history refreshes every 60 seconds.
      </div>

      <div className="setup-measurements" aria-live="polite">
        {setups.map((setup) => {
          const measurement = getSetupMeasurement(setup);
          const directionClass = setup.direction === "LONG" ? "long" : "short";
          return (
            <div className={`setup-measurement ${directionClass}`} key={setup.direction}>
              <strong>{setup.direction} FORECAST</strong>
              <span>{setup.stage}</span>
              {measurement ? (
                <div className="measurement-levels">
                  <span>Entry {measurement.entry.toLocaleString("en-US", { maximumFractionDigits: 6 })}</span>
                  <span>SL {measurement.stopLoss.toLocaleString("en-US", { maximumFractionDigits: 6 })}</span>
                  <span>TP1 {measurement.target1.toLocaleString("en-US", { maximumFractionDigits: 6 })}</span>
                  <span>TP2 {measurement.target2.toLocaleString("en-US", { maximumFractionDigits: 6 })}</span>
                  <small>
                    Risk {measurement.riskPercent.toFixed(2)}% · TP1{" "}
                    {measurement.target1Percent.toFixed(2)}% ({measurement.target1R.toFixed(2)}R) · TP2{" "}
                    {measurement.target2Percent.toFixed(2)}% ({measurement.target2R.toFixed(2)}R)
                  </small>
                </div>
              ) : (
                <small>No entry / SL / TP plan from the scanner yet.</small>
              )}
            </div>
          );
        })}
        {setups.length === 0 && (
          <div className="no-setup">No directional setup from the scanner yet.</div>
        )}
      </div>

      <PositionMeasurement
        key={`${market}:${timeframe}`}
        setups={setups}
        lastPrice={lastPrice}
        onPlansChange={handlePositionPlansChange}
      />

      <div className="market-chart-legend" aria-label="Visible chart indicators">
        <span className="last-price" title="Latest market price">LAST · {lastPrice === null ? "—" : formatChartValue(lastPrice)}</span>
        {indicators.ema20 && <span className="ema20" title="EMA 20: short-term trend average">EMA20 short · {emaReadings[0] == null ? "—" : formatChartValue(emaReadings[0])}</span>}
        {indicators.ema50 && <span className="ema50" title="EMA 50: intermediate trend average">EMA50 mid · {emaReadings[1] == null ? "—" : formatChartValue(emaReadings[1])}</span>}
        {indicators.ema200 && <span className="ema200" title="EMA 200: long-term trend average">EMA200 long · {emaReadings[2] == null ? "—" : formatChartValue(emaReadings[2])}</span>}
        {indicators.rsi && <span className="indicator-summary" title="Relative Strength Index: recent momentum from 0 to 100">RSI14 momentum · {rsi == null ? "—" : rsi.toFixed(1)}</span>}
        {indicators.atr && <span className="indicator-summary" title="Average True Range: average price movement per candle">ATR14 range · {atr == null ? "—" : formatChartValue(atr)}</span>}
        <span className="volume-legend" title="Bars show traded volume for each candle">VOLUME bars</span>
      </div>

      <div className="market-chart-plot">
        <div ref={containerRef} className="market-chart-canvas" />
        <div
          className={`chart-drawing-input${drawingTool ? " active" : ""}`}
          aria-hidden="true"
          onPointerDown={handleDrawingPointerDown}
          onPointerUp={handleDrawingPointerUp}
        />
        <svg
          className="market-chart-drawings"
          viewBox={`0 0 ${plotSize.width} ${plotSize.height}`}
          data-revision={drawingRevision}
          aria-hidden="true"
        >
          {marketValueZones}
          {setupFvgRegions}
          {setupMeasurementRegions}
          {drawingElements}
          {pendingCoordinates && (
            <circle
              cx={pendingCoordinates[0].x}
              cy={pendingCoordinates[0].y}
              r="4"
              className="pending-drawing-point"
            />
          )}
        </svg>
      </div>

      <div className="market-chart-line-key" aria-label="Chart line key with exact prices">
        <strong>CHART KEY</strong>
        {visibleChartLevels.length ? visibleChartLevels.map((level) => (
          <span key={level.id} title={`${level.label}: ${formatChartValue(level.price)}`}>
            <i style={{ backgroundColor: level.color }} />
            {level.label} · {formatChartValue(level.price)}
          </span>
        )) : (
          <small>No active setup or nearby key levels. No extra price lines are drawn.</small>
        )}
      </div>

      <div className="market-chart-intelligence">
        {indicators.rsi && <div><small title="Relative Strength Index: recent momentum from 0 to 100">RSI 14 · MOMENTUM</small><strong>{rsi === null ? "—" : rsi.toFixed(1)}</strong></div>}
        {indicators.atr && <div><small title="Average True Range: average price movement per candle">ATR 14 · CANDLE RANGE</small><strong>{atr === null ? "—" : formatChartValue(atr)}</strong></div>}
        <div><small>RELATIVE VOLUME · {MARKET_TIMEFRAMES.find((item) => item.seconds === timeframe)?.label ?? "SELECTED"} / 20</small><strong>{coachAnalysis?.indicators.volumeRatio20 == null ? "Unavailable" : `${coachAnalysis.indicators.volumeRatio20.toFixed(2)}× average`}</strong></div>
        <div><small>HIGHER-TIMEFRAME BIAS</small><strong>{coachAnalysis?.multiTimeframe.higherTimeframeDirection ?? "Unavailable"}</strong></div>
        <div><small>EMA TREND</small><strong>{trend}</strong></div>
      </div>

      <div className="market-chart-footer">
        <span>
          Source: Vest Markets · live kline feed + OHLCV history · {historyStatus}
        </span>
        <span>Updated: {lastUpdated || "Waiting"}</span>
      </div>

      <style jsx>{`
        .market-chart { width: 100%; min-width: 0; }
        .market-chart:fullscreen { position:relative; box-sizing:border-box; width:100vw; height:100dvh; min-height:100dvh; padding:16px; overflow:hidden; background:#0d1724; display:flex; flex-direction:column; }
        .market-chart-toolbar { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
        .market-chart-info { min-width:0; }
        .market-chart-actions { display:flex; align-items:flex-end; gap:8px; flex-wrap:wrap; }
        .market-chart-label { color:#7e91ad; font-size:10px; letter-spacing:1.5px; font-weight:800; }
        .market-chart-price { color:#edf3ff; font-size:25px; font-weight:750; margin-top:7px; }
        .market-chart-status { color:#8ca2ba; font-size:10px; margin-top:4px; }
        .market-chart-timeframes { display:flex; gap:6px; margin:15px 0 8px; flex-wrap:wrap; }
        .market-chart-timeframes button { border:1px solid #26394d; background:#101c2b; color:#91a4bd; padding:7px 11px; border-radius:6px; cursor:pointer; font-size:11px; }
        .market-chart-timeframes button.selected { background:#17413f; color:#78e5d8; border-color:#327c78; }
        .market-chart-plot { position:relative; width:100%; height:390px; min-height:320px; }
        .market-chart-canvas { width:100%; height:100%; }
        .chart-drawing-input { position:absolute; z-index:2; inset:0; pointer-events:none; }
        .chart-drawing-input.active { pointer-events:auto; touch-action:none; cursor:crosshair; }
        .market-chart-drawings { position:absolute; inset:0; width:100%; height:100%; overflow:hidden; pointer-events:none; }
        .automatic-fvg rect { stroke-width:1; }
        .automatic-fvg rect { stroke-width:2; }
        .automatic-fvg.long rect { fill:rgba(53,201,154,.24); stroke:rgba(53,201,154,.96); }
        .automatic-fvg.short rect { fill:rgba(239,107,120,.24); stroke:rgba(239,107,120,.96); }
        .automatic-fvg text { fill:#ffffff; font-size:10px; font-weight:900; paint-order:stroke; stroke:#09121f; stroke-width:3px; stroke-linejoin:round; }
        .market-value-zones { pointer-events:none; }
        .market-value-zones .premium-zone { fill:rgba(239,107,120,.055); }
        .market-value-zones .discount-zone { fill:rgba(53,201,154,.055); }
        .market-value-zones text { fill:#b8c8db; font-size:8px; font-weight:800; letter-spacing:.4px; paint-order:stroke; stroke:#09121f; stroke-width:2px; stroke-linejoin:round; }
        .user-drawing { stroke:#65b5f6; stroke-width:2; stroke-dasharray:6 4; }
        .user-drawing-area { fill:rgba(93,169,233,.12); stroke:#65b5f6; stroke-width:2; stroke-dasharray:6 4; }
        .drawing-label { fill:#dcecff; font-size:9px; font-weight:800; paint-order:stroke; stroke:#09121f; stroke-width:3px; stroke-linejoin:round; }
        .position-region { pointer-events:none; }
        .risk-region { fill:rgba(239,107,120,.2); stroke:rgba(239,107,120,.7); stroke-width:1; }
        .reward-region { fill:rgba(53,201,154,.16); stroke:rgba(53,201,154,.65); stroke-width:1; }
        .position-region text { fill:#edf3ff; font-size:8px; font-weight:800; paint-order:stroke; stroke:#09121f; stroke-width:2px; stroke-linejoin:round; }
        .pending-drawing-point { fill:#65b5f6; stroke:#e9f4ff; stroke-width:1.5; }
        .market-chart:fullscreen .market-chart-plot { flex:1 1 0; height:auto; min-height:0; }
        .market-chart:fullscreen.chart-focus-mode { padding:0; }
        .chart-focus-mode .market-chart-toolbar { position:absolute; z-index:12; top:10px; left:12px; right:12px; align-items:flex-start; pointer-events:none; }
        .chart-focus-mode .market-chart-toolbar > * { pointer-events:auto; }
        .chart-focus-mode .market-chart-info,.chart-focus-mode .market-chart-actions { border:1px solid rgba(51,72,93,.9); border-radius:7px; background:rgba(9,18,31,.88); padding:7px 9px; }
        .chart-focus-mode .market-chart-price { margin:0; font-size:14px; }
        .chart-focus-mode .market-chart-label { display:block; font-size:8px; letter-spacing:.5px; }
        .chart-focus-mode .market-chart-status { display:none; }
        .chart-focus-mode .market-chart-actions { align-items:center; gap:5px; }
        .chart-focus-mode .paper-chart-summary,.chart-focus-mode .setup-measurements,.chart-focus-mode .position-planner,.chart-focus-mode .indicator-guide,.chart-focus-mode .market-chart-intelligence,.chart-focus-mode .market-chart-timeframes,.chart-focus-mode .chart-tools,.chart-focus-mode .market-chart-line-key,.chart-focus-mode .market-chart-footer { display:none; }
        .chart-focus-mode .market-chart-plot { flex:1 1 0; width:100%; height:100%; min-height:0; }
        .chart-focus-mode .market-chart-line-key { max-height:44px; margin:4px 0 6px; padding:5px; }
        .fullscreen-coach { position:absolute; z-index:10; top:62px; right:12px; width:min(340px,calc(100vw - 24px)); max-height:calc(100dvh - 76px); overflow:auto; padding:12px; border:1px solid #33485d; border-radius:8px; background:rgba(9,18,31,.95); box-shadow:0 12px 34px rgba(0,0,0,.32); }
        .fullscreen-coach-heading { display:flex; justify-content:space-between; align-items:center; gap:8px; padding-bottom:8px; border-bottom:1px solid #26394d; }
        .fullscreen-coach-heading strong { color:#e6edf7; font-size:10px; }
        .fullscreen-coach-heading span { color:#78e5d8; font-size:9px; }
        .fullscreen-coach-section { margin-top:9px; }
        .fullscreen-coach-section small { color:#7e91ad; font-size:8px; font-weight:800; letter-spacing:.5px; }
        .fullscreen-coach-section p { color:#c2d0df; font-size:10px; line-height:1.5; margin:4px 0 0; }
        .fullscreen-coach-setup { display:grid; gap:3px; margin-top:8px; padding-top:7px; border-top:1px solid #26394d; }
        .fullscreen-coach-setup strong { color:#e6b85c; font-size:9px; }
        .fullscreen-coach-setup span,.fullscreen-coach-foot { color:#91a4bd; font-size:8px; line-height:1.5; }
        .fullscreen-coach-foot { display:block; margin-top:8px; }
        .market-chart-legend { display:flex; flex-wrap:wrap; gap:5px; max-width:100%; margin:4px 0; pointer-events:none; }
        .market-chart-legend span { border:1px solid #293d51; border-radius:5px; background:rgba(9,18,31,.88); padding:4px 6px; font-size:9px; white-space:nowrap; }
        .last-price { color:#edf3ff; } .ema20 { color:#e6b85c; } .ema50 { color:#5da9e9; } .ema200 { color:#b18be8; } .volume-legend { color:#91a4bd; } .indicator-summary { color:#b9c9dc; }
        .indicator-guide { margin:-4px 0 8px; color:#8194ac; font-size:9px; line-height:1.5; }
        .market-chart-line-key { display:flex; align-items:center; flex-wrap:wrap; gap:6px; max-height:76px; overflow:auto; margin:7px 0 10px; padding:7px; border:1px solid #26394d; border-radius:6px; background:#0b1522; }
        .market-chart-line-key > strong { color:#71849e; font-size:8px; letter-spacing:.6px; }
        .market-chart-line-key > span { display:inline-flex; align-items:center; gap:4px; max-width:100%; padding:3px 5px; border-radius:4px; background:#101c2b; color:#d5dfeb; font-size:8px; white-space:nowrap; }
        .market-chart-line-key i { width:8px; height:2px; flex:none; }
        .market-chart-line-key small { color:#91a4bd; font-size:8px; }
        .paper-chart-summary { display:grid; gap:8px; margin:8px 0 12px; padding:10px; border:1px solid #26394d; border-radius:8px; background:#101c2b; }
        .paper-chart-metrics,.paper-chart-strategies { display:flex; align-items:center; flex-wrap:wrap; gap:9px 16px; }
        .paper-chart-metrics > span,.paper-chart-strategies > span { display:grid; gap:4px; min-width:90px; color:#aab9cc; font-size:9px; }
        .paper-chart-metrics small { color:#71849e; font-size:8px; letter-spacing:.5px; }
        .paper-chart-metrics strong,.paper-chart-strategies strong { color:#e6edf7; font-size:10px; }
        .paper-chart-strategies { border-top:1px solid #26394d; padding-top:8px; }
        .paper-chart-strategies > span { min-width:130px; }
        .paper-chart-strategies strong { font-size:9px; }
        .long-color,.bot-running { color:#35c99a !important; }
        .short-color,.bot-stopped { color:#ef6b78 !important; }
        .no-results { color:#71849e !important; }
        .chart-tools { display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin:10px 0; }
        .tool-group-label { color:#71849e; font-size:9px; font-weight:800; letter-spacing:.8px; }
        .tool-separator { height:20px; border-left:1px solid #26394d; margin:0 4px; }
        .chart-action { border:1px solid #26394d; background:#101c2b; color:#91a4bd; padding:7px 9px; border-radius:6px; cursor:pointer; font-size:10px; }
        .chart-action.active-tool { color:#78e5d8; background:#17413f; border-color:#327c78; }
        .chart-action:disabled { opacity:.45; cursor:not-allowed; }
        .drawing-hint { color:#78e5d8; font-size:10px; }
        .setup-measurements { display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); gap:8px; margin:10px 0; }
        .setup-measurement { display:grid; grid-template-columns:auto 1fr; gap:5px 10px; background:#101c2b; border:1px solid #26394d; border-left:3px solid #71849e; border-radius:8px; padding:10px; min-width:0; }
        .setup-measurement.long { border-left-color:#35c99a; }
        .setup-measurement.short { border-left-color:#ef6b78; }
        .setup-measurement > strong { font-size:10px; letter-spacing:.7px; color:#35c99a; }
        .setup-measurement.short > strong { color:#ef6b78; }
        .setup-measurement > span { justify-self:end; color:#91a4bd; font-size:10px; text-align:right; }
        .measurement-levels { grid-column:1/-1; display:flex; flex-wrap:wrap; gap:6px 12px; color:#d5dfeb; font-size:10px; }
        .measurement-levels small,.setup-measurement > small { flex-basis:100%; color:#91a4bd; font-size:9px; }
        .no-setup { color:#91a4bd; font-size:10px; padding:8px; }
        .market-chart-intelligence { display:grid; grid-template-columns:repeat(auto-fit,minmax(130px,1fr)); gap:8px; margin:12px 0; }
        .market-chart-intelligence div { background:#101c2b; border:1px solid #26394d; border-radius:8px; padding:10px; min-width:0; }
        .market-chart-intelligence small { display:block; color:#7e91ad; font-size:9px; margin-bottom:5px; }
        .market-chart-intelligence strong { color:#e6edf7; font-size:11px; overflow-wrap:anywhere; }
        .market-chart-footer { display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; color:#71849e; font-size:9px; border-top:1px solid #1e2e41; padding-top:10px; }
        @media(max-width:520px) {
          .market-chart-intelligence { grid-template-columns:1fr 1fr; }
          .market-chart:fullscreen { padding:9px; }
          .market-chart:fullscreen.chart-focus-mode { padding:0; }
          .chart-focus-mode .market-chart-toolbar { top:6px; left:6px; right:6px; gap:5px; }
          .chart-focus-mode .market-chart-info,.chart-focus-mode .market-chart-actions { padding:6px; }
          .chart-focus-mode .market-chart-price { font-size:12px; }
          .chart-focus-mode .chart-action { padding:6px 7px; font-size:9px; }
          .fullscreen-coach { top:auto; right:8px; bottom:8px; width:min(310px,calc(100vw - 16px)); max-height:42dvh; }
        }
      `}</style>
    </section>
  );
}
