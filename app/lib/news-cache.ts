export type NewsArticle = {
  title: string;
  url: string;
  source: string;
  published: string | null;
  country?: string | null;
};

export type CachedNews = {
  category: string;
  retrievedAt: string;
  articles: NewsArticle[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isNewsArticle(value: unknown): value is NewsArticle {
  if (!isRecord(value)) return false;
  return (
    typeof value.title === "string" &&
    typeof value.url === "string" &&
    typeof value.source === "string" &&
    (typeof value.published === "string" || value.published === null) &&
    (value.country === undefined ||
      typeof value.country === "string" ||
      value.country === null)
  );
}

export function parseCachedNews(
  value: unknown,
  expectedCategory: string
): CachedNews | null {
  if (
    !isRecord(value) ||
    value.category !== expectedCategory ||
    typeof value.retrievedAt !== "string" ||
    !Array.isArray(value.articles) ||
    !value.articles.every(isNewsArticle)
  ) {
    return null;
  }

  return {
    category: expectedCategory,
    retrievedAt: value.retrievedAt,
    articles: value.articles,
  };
}
