import { NextResponse } from "next/server.js";

export const runtime = "nodejs";

type NewsArticle = {
  title: string;
  url: string;
  source: string;
  published: string | null;
  country: string | null;
  language: string | null;
  image: string | null;
};

type CachedNews = {
  articles: NewsArticle[];
  retrievedAt: string;
};

const cachedNews = new Map<string, CachedNews>();
const cacheHeaders = {
  "Cache-Control": "public, max-age=0, s-maxage=60, stale-while-revalidate=300",
};

const categories: Record<string, string> = {
  all: '(financial markets OR economy OR stocks OR cryptocurrency OR gold OR oil OR Federal Reserve OR inflation OR geopolitics)',
  markets: '(stock market OR financial markets OR Wall Street OR equities)',
  crypto: '(Bitcoin OR Ethereum OR cryptocurrency OR digital assets)',
  commodities: '(gold OR silver OR crude oil OR natural gas OR copper)',
  economy: '(Federal Reserve OR inflation OR interest rates OR employment OR GDP)',
  technology: '(artificial intelligence OR semiconductors OR technology companies)',
  geopolitics: '(trade war OR tariffs OR sanctions OR war OR central bank OR energy crisis)',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseArticle(value: unknown): NewsArticle | null {
  if (!isRecord(value) || typeof value.title !== "string" ||
      typeof value.url !== "string" || !value.title || !value.url) {
    return null;
  }

  return {
    title: value.title,
    url: value.url,
    source: typeof value.domain === "string" ? value.domain : "Unknown publisher",
    published: typeof value.seendate === "string" ? value.seendate : null,
    country: typeof value.sourcecountry === "string" ? value.sourcecountry : null,
    language: typeof value.language === "string" ? value.language : null,
    image: typeof value.socialimage === "string" ? value.socialimage : null,
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const category = url.searchParams.get("category") || "all";
  const query = categories[category];

  if (!query) {
    return NextResponse.json(
      { error: "Unknown news category." },
      { status: 400 }
    );
  }

  try {
    const params = new URLSearchParams({
      query: query + " sourcelang:English",
      mode: "ArtList",
      format: "json",
      maxrecords: "30",
      timespan: "24h",
      sort: "DateDesc",
    });

    const response = await fetch(
      `https://api.gdeltproject.org/api/v2/doc/doc?${params.toString()}`,
      {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!response.ok) {
      throw new Error(`News provider returned HTTP ${response.status}.`);
    }

    const data: unknown = await response.json();
    if (!isRecord(data) || !Array.isArray(data.articles)) {
      throw new Error("News provider returned an invalid article list.");
    }

    const articles = data.articles
      .map(parseArticle)
      .filter((article): article is NewsArticle => article !== null);
    const retrievedAt = new Date().toISOString();
    cachedNews.set(category, { articles, retrievedAt });

    return NextResponse.json({
      category,
      provider: "GDELT Project",
      retrievedAt,
      articleCount: articles.length,
      articles,
      stale: false,
      note: "Headlines are sourced from external publishers. Verify the original article before acting on them.",
    }, { headers: cacheHeaders });
  } catch (error) {
    console.warn(
      "Global news refresh failed.",
      error instanceof Error ? error.message : "Unknown news provider error."
    );
    const cached = cachedNews.get(category);
    if (cached) {
      return NextResponse.json({
        category,
        provider: "GDELT Project",
        retrievedAt: cached.retrievedAt,
        articleCount: cached.articles.length,
        articles: cached.articles,
        stale: true,
        note: "Showing the most recently cached headlines because the provider did not respond.",
      }, { headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json(
      { error: "News is temporarily unavailable. Please try again shortly." },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
