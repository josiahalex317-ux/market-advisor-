export type EmotionTag = "calm" | "fomo" | "fear" | "revenge" | "other";

export type JournalTrade = {
  id: number;
  symbol: string;
  side: "LONG" | "SHORT";
  entry: number;
  exit: number;
  notes: string;
  pnl: number;
  planFollowed?: boolean;
  emotion?: EmotionTag;
};

type Summary = {
  count: number;
  winRatePct: number | null;
  averageReturnPct: number | null;
};

export type TradingProfile = {
  tradeCount: number;
  winningTradeCount: number;
  losingTradeCount: number;
  winRatePct: number | null;
  averageReturnPct: number | null;
  averageWinPct: number | null;
  averageLossPct: number | null;
  planFollowedCount: number;
  planFollowedWinRatePct: number | null;
  planDeviationCount: number;
  planDeviationWinRatePct: number | null;
  latestTenWinRatePct: number | null;
  priorTenWinRatePct: number | null;
  insights: string[];
};

function summarize(trades: JournalTrade[]): Summary {
  if (!trades.length) {
    return { count: 0, winRatePct: null, averageReturnPct: null };
  }

  const wins = trades.filter((trade) => trade.pnl > 0).length;
  const averageReturnPct =
    trades.reduce((sum, trade) => sum + (trade.pnl / trade.entry) * 100, 0) /
    trades.length;

  return {
    count: trades.length,
    winRatePct: Math.round((wins / trades.length) * 1000) / 10,
    averageReturnPct: Math.round(averageReturnPct * 10) / 10,
  };
}

function averageReturnPct(trades: JournalTrade[]) {
  if (!trades.length) return null;

  const average =
    trades.reduce((sum, trade) => sum + (trade.pnl / trade.entry) * 100, 0) /
    trades.length;
  return Math.round(average * 10) / 10;
}

export function buildTradingProfile(trades: JournalTrade[]): TradingProfile {
  const chronological = [...trades].sort((a, b) => a.id - b.id);
  const wins = trades.filter((trade) => trade.pnl > 0);
  const losses = trades.filter((trade) => trade.pnl < 0);
  const followedPlan = trades.filter((trade) => trade.planFollowed === true);
  const deviatedFromPlan = trades.filter((trade) => trade.planFollowed === false);
  const latestTen = summarize(chronological.slice(-10));
  const priorTen = summarize(chronological.slice(-20, -10));
  const overall = summarize(trades);
  const insights: string[] = [];

  if (!trades.length) {
    insights.push("Log completed trades and optional process tags to start building your profile.");
  } else if (trades.length < 3) {
    insights.push("The journal has too few records to identify reliable patterns yet.");
  }

  const bySide: Record<"LONG" | "SHORT", JournalTrade[]> = {
    LONG: trades.filter((trade) => trade.side === "LONG"),
    SHORT: trades.filter((trade) => trade.side === "SHORT"),
  };
  const sideSummaries = (["LONG", "SHORT"] as const)
    .map((side) => ({ side, ...summarize(bySide[side]) }))
    .filter((summary) => summary.count >= 3 && summary.averageReturnPct !== null)
    .sort((a, b) => (b.averageReturnPct ?? 0) - (a.averageReturnPct ?? 0));

  if (
    sideSummaries.length === 2 &&
    sideSummaries[0].averageReturnPct !== sideSummaries[1].averageReturnPct
  ) {
    const stronger = sideSummaries[0];
    const weaker = sideSummaries[1];
    insights.push(
      `${stronger.side} trades have the higher recorded average price return (${stronger.averageReturnPct}%, n=${stronger.count} vs. ${weaker.averageReturnPct}%, n=${weaker.count}). This is descriptive, not proof of an edge.`
    );
  }

  const bySymbol = new Map<string, JournalTrade[]>();
  for (const trade of trades) {
    bySymbol.set(trade.symbol, [...(bySymbol.get(trade.symbol) ?? []), trade]);
  }

  const symbolSummaries = [...bySymbol.entries()]
    .map(([symbol, symbolTrades]) => ({
      symbol,
      ...summarize(symbolTrades),
    }))
    .filter((summary) => summary.count >= 3 && summary.averageReturnPct !== null)
    .sort((a, b) => (b.averageReturnPct ?? 0) - (a.averageReturnPct ?? 0));

  if (
    symbolSummaries.length > 1 &&
    symbolSummaries[0].averageReturnPct !==
      symbolSummaries[symbolSummaries.length - 1].averageReturnPct
  ) {
    const stronger = symbolSummaries[0];
    const weaker = symbolSummaries[symbolSummaries.length - 1];
    insights.push(
      `Recorded average price returns vary by market (${stronger.symbol}: ${stronger.averageReturnPct}%, n=${stronger.count}; ${weaker.symbol}: ${weaker.averageReturnPct}%, n=${weaker.count}). Review the setups before drawing conclusions.`
    );
  }

  if (followedPlan.length >= 3 && deviatedFromPlan.length >= 3) {
    const followedSummary = summarize(followedPlan);
    const deviatedSummary = summarize(deviatedFromPlan);
    insights.push(
      `Trades marked “followed plan” have a ${followedSummary.winRatePct}% recorded win rate (n=${followedSummary.count}), versus ${deviatedSummary.winRatePct}% for “deviated” (n=${deviatedSummary.count}). This is self-reported association, not causation.`
    );
  }

  if (latestTen.count >= 5 && priorTen.count >= 5) {
    const change = (latestTen.winRatePct ?? 0) - (priorTen.winRatePct ?? 0);
    const trend = change > 0 ? "up" : change < 0 ? "down" : "unchanged";
    insights.push(
      `Your latest ${latestTen.count} trades have a ${latestTen.winRatePct}% win rate, ${trend} from ${priorTen.winRatePct}% in the prior ${priorTen.count}. Compare this with process notes and costs.`
    );
  }

  const byEmotion = new Map<EmotionTag, JournalTrade[]>();
  for (const trade of trades) {
    if (!trade.emotion) continue;
    byEmotion.set(trade.emotion, [...(byEmotion.get(trade.emotion) ?? []), trade]);
  }

  const emotionSummaries = [...byEmotion.entries()]
    .map(([emotion, taggedTrades]) => ({
      emotion,
      ...summarize(taggedTrades),
    }))
    .filter((summary) => summary.count >= 3)
    .sort((a, b) => (a.winRatePct ?? 0) - (b.winRatePct ?? 0));

  const lowestEmotion = emotionSummaries[0];
  if (lowestEmotion && emotionSummaries.length === 1) {
    insights.push(
      `You tagged “${lowestEmotion.emotion}” in ${lowestEmotion.count} trades, with a ${lowestEmotion.winRatePct}% recorded win rate. Use it as a reflection prompt, not a conclusion about that mindset.`
    );
  } else if (lowestEmotion && emotionSummaries.length > 1) {
    insights.push(
      `Trades tagged “${lowestEmotion.emotion}” have the lowest recorded win rate (${lowestEmotion.winRatePct}%, n=${lowestEmotion.count}). Treat this as a review prompt, not a conclusion about that mindset.`
    );
  }

  if (trades.length >= 3 && insights.length <= 1) {
    insights.push("Keep tagging plan follow-through and mindset to make future coaching more specific.");
  }

  return {
    tradeCount: trades.length,
    winningTradeCount: wins.length,
    losingTradeCount: losses.length,
    winRatePct: overall.winRatePct,
    averageReturnPct: overall.averageReturnPct,
    averageWinPct: averageReturnPct(wins),
    averageLossPct: averageReturnPct(losses),
    planFollowedCount: followedPlan.length,
    planFollowedWinRatePct: followedPlan.length
      ? summarize(followedPlan).winRatePct
      : null,
    planDeviationCount: deviatedFromPlan.length,
    planDeviationWinRatePct: deviatedFromPlan.length
      ? summarize(deviatedFromPlan).winRatePct
      : null,
    latestTenWinRatePct: latestTen.winRatePct,
    priorTenWinRatePct: priorTen.count ? priorTen.winRatePct : null,
    insights,
  };
}
