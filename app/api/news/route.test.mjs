import assert from "node:assert/strict";
import { test } from "node:test";
import { GET } from "./route.ts";

test("news route returns validated headlines with short shared caching", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    articles: [{
      title: "Market update",
      url: "https://news.example/market",
      domain: "news.example",
      seendate: "2026-12-31T12:00:00Z",
    }],
  }), { status: 200 });

  try {
    const response = await GET(
      new Request("https://market.example/api/news?category=markets")
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.articles.length, 1);
    assert.equal(payload.articles[0].title, "Market update");
    assert.equal(payload.stale, false);
    assert.match(response.headers.get("cache-control"), /s-maxage=60/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("news route serves the last headlines when the provider is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });

  try {
    const response = await GET(
      new Request("https://market.example/api/news?category=markets")
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.stale, true);
    assert.equal(payload.articles[0].title, "Market update");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
