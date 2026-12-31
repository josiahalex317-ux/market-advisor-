import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractGeminiText,
  generateGeminiText,
} from "./gemini.ts";

test("uses Gemini 3.8 Flash when no model override is configured", async () => {
  const originalFetch = globalThis.fetch;
  const oldKey = process.env.GEMINI_API_KEY;
  const oldModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_API_KEY = "test-gemini-key";
  delete process.env.GEMINI_MODEL;
  let observedUrl = "";
  globalThis.fetch = async (url) => {
    observedUrl = String(url);
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "Test response" }] } }],
    }), { status: 200 });
  };

  try {
    const result = await generateGeminiText({
      systemInstruction: "Use supplied data only.",
      contents: [{ role: "user", text: "Explain the setup." }],
      maxOutputTokens: 200,
    });
    assert.equal(result.model, "gemini-3.8-flash");
    assert.match(observedUrl, /models\/gemini-3\.8-flash:generateContent$/);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = oldModel;
  }
});

test("Gemini text parser joins text parts and rejects empty candidates", () => {
  assert.equal(extractGeminiText({
    candidates: [{
      content: { parts: [{ text: "Market " }, { text: "context." }] },
    }],
  }), "Market context.");
  assert.throws(
    () => extractGeminiText({ candidates: [] }),
    /Gemini returned no text/
  );
});

test("Gemini requests keep the API key in a header and accept the configured model", async () => {
  const originalFetch = globalThis.fetch;
  const oldKey = process.env.GEMINI_API_KEY;
  const oldModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_API_KEY = "test-gemini-key";
  process.env.GEMINI_MODEL = "gemini-test-model";
  let observedUrl = "";
  let observedRequest;
  globalThis.fetch = async (url, options) => {
    observedUrl = String(url);
    observedRequest = options;
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "Test response" }] } }],
    }), { status: 200 });
  };

  try {
    const result = await generateGeminiText({
      systemInstruction: "Use supplied data only.",
      contents: [{ role: "user", text: "Explain the setup." }],
      maxOutputTokens: 200,
    });
    assert.equal(result.text, "Test response");
    assert.equal(result.model, "gemini-test-model");
    assert.match(observedUrl, /models\/gemini-test-model:generateContent$/);
    assert.equal(observedUrl.includes("test-gemini-key"), false);
    assert.equal(observedRequest.headers["x-goog-api-key"], "test-gemini-key");
  } finally {
    globalThis.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = oldModel;
  }
});

test("Gemini quota errors are concise and do not expose provider details", async () => {
  const originalFetch = globalThis.fetch;
  const oldKey = process.env.GEMINI_API_KEY;
  const oldModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_API_KEY = "test-gemini-key";
  process.env.GEMINI_MODEL = "gemini-test-model";
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: {
      message: "Quota exceeded: free-tier_input_tokens_per_minute is 0.",
    },
  }), { status: 429 });

  try {
    await assert.rejects(
      generateGeminiText({
        systemInstruction: "Use supplied data only.",
        contents: [{ role: "user", text: "Explain the setup." }],
        maxOutputTokens: 200,
      }),
      (error) => {
        assert.match(error.message, /quota is unavailable/);
        assert.doesNotMatch(error.message, /free-tier_input_tokens/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = oldModel;
  }
});
