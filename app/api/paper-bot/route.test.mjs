import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server.js";
import { GET } from "./route.ts";
import {
  createPaperBotSession,
  PAPER_BOT_COOKIE,
} from "../../lib/paper-bot-auth.ts";

async function withEnv(values, run) {
  const original = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]])
  );
  Object.assign(process.env, values);
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function requestWithSession() {
  const session = createPaperBotSession();
  return new NextRequest("https://market.example/api/paper-bot", {
    headers: { cookie: `${PAPER_BOT_COOKIE}=${session}` },
  });
}

test("production paper-bot endpoint explains that localhost workers are unreachable", async () => {
  await withEnv({
    NODE_ENV: "production",
    PAPER_BOT_SESSION_SECRET: "test-session-secret-long-enough-123",
    PAPER_BOT_WORKER_SECRET: "test-worker-secret-long-enough-123456",
    PAPER_BOT_WORKER_URL: "http://localhost:8787",
  }, async () => {
    const response = await GET(requestWithSession());
    const payload = await response.json();

    assert.equal(response.status, 502);
    assert.match(payload.error, /localhost paper worker/i);
    assert.match(payload.error, /public HTTPS address/i);
  });
});

test("paper-bot endpoint translates fetch failures into a useful connection message", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed");
  };

  try {
    await withEnv({
      NODE_ENV: "production",
      PAPER_BOT_SESSION_SECRET: "test-session-secret-long-enough-123",
      PAPER_BOT_WORKER_SECRET: "test-worker-secret-long-enough-123456",
      PAPER_BOT_WORKER_URL: "https://worker.example",
    }, async () => {
      const response = await GET(requestWithSession());
      const payload = await response.json();

      assert.equal(response.status, 502);
      assert.match(payload.error, /Cannot reach the paper bot worker/);
      assert.doesNotMatch(payload.error, /fetch failed/);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
