import { NextResponse } from "next/server";

export const runtime = "nodejs";

const categories: Record<string, string> = {
  all: '(financial markets OR economy OR stocks OR cryptocurrency OR gold OR oil OR Federal Reserve OR inflation OR geopolitics)',
  markets: '(stock market OR financial markets OR Wall Street OR equities)',
  crypto: '(Bitcoin OR Ethereum OR cryptocurrency OR digital assets)',
  commodities: '(gold OR silver OR crude oil OR natural gas OR copper)',
  economy: '(Federal Reserve OR inflation OR interest rates OR employment OR GDP)',
  technology: '(artificial intelligence OR semiconductors OR technology companies)',
  geopolitics: '(trade war OR tariffs OR sanctions OR war OR central bank OR energy crisis)',
};

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const category = url.searchParams.get("category") || "all";
    const query = categories[category];

    if (!query) {
      return NextResponse.json(
        { error: "Unknown news category." },
        { status: 400 }
      );
    }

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
      return NextResponse.json(
        { error: "The global news provider is temporarily unavailable." },
        { status: 502 }
      );
    }

    const data = await response.json();

    const articles = (data.articles || [])
      .filter((item: any) => item.title && item.url)
      .map((item: any) => ({
        title: item.title,
        url: item.url,
        source: item.domain || "Unknown publisher",
        published: item.seendate || null,
        country: item.sourcecountry || null,
        language: item.language || null,
        image: item.socialimage || null,
      }));

    return NextResponse.json({
      category,
      provider: "GDELT Project",
      retrievedAt: new Date().toISOString(),
      articleCount: articles.length,
      articles,
      note: "Headlines are sourced from external publishers. Verify the original article before acting on them.",
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to retrieve global news right now." },
      { status: 502 }
    );
  }
}
