import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCachedNews } from "./news-cache.ts";

test("accepts saved headlines only for their matching category", () => {
  const cached = {
    category: "markets",
    retrievedAt: "2026-12-31T12:00:00.000Z",
    articles: [{
      title: "Market update",
      url: "https://news.example/market",
      source: "news.example",
      published: null,
    }],
  };

  assert.deepEqual(parseCachedNews(cached, "markets"), cached);
  assert.equal(parseCachedNews(cached, "crypto"), null);
});

test("rejects malformed or unsafe local headline cache data", () => {
  assert.equal(parseCachedNews({
    category: "markets",
    retrievedAt: "2026-12-31T12:00:00.000Z",
    articles: [{ title: "No URL", source: "news.example", published: null }],
  }, "markets"), null);
});
