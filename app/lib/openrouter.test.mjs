import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_OPENROUTER_MODEL,
  extractOpenRouterText,
  generateOpenRouterText,
} from "./openrouter.ts";

test("uses the default OpenRouter model when no override is configured", async () => {
  const originalFetch = globalThis.fetch;
  const oldKey = process.env.OPENROUTER_API_KEY;
  const oldModel = process.env.OPENROUTER_MODEL;
  process.env.OPENROUTER_API_KEY = "test-openrouter-key";
  delete process.env.OPENROUTER_MODEL;
  let observedRequest;
  globalThis.fetch = async (_url, options) => {
    observedRequest = options;
    return new Response(JSON.stringify({
      choices: [{ message: { content: "Test response" } }],
    }), { status: 200 });
  };

  try {
    const result = await generateOpenRouterText({
      systemInstruction: "Use supplied data only.",
      contents: [{ role: "user", text: "Explain the setup." }],
      maxOutputTokens: 200,
    });
    assert.equal(result.model, DEFAULT_OPENROUTER_MODEL);
    assert.equal(JSON.parse(observedRequest.body).model, DEFAULT_OPENROUTER_MODEL);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.OPENROUTER_MODEL;
    else process.env.OPENROUTER_MODEL = oldModel;
  }
});

test("OpenRouter text parser handles string and text-part content", () => {
  assert.equal(extractOpenRouterText({
    choices: [{ message: { content: "Market context." } }],
  }), "Market context.");
  assert.equal(extractOpenRouterText({
    choices: [{ message: { content: [{ text: "Market " }, { text: "context." }] } }],
  }), "Market context.");
  assert.throws(
    () => extractOpenRouterText({ choices: [] }),
    /OpenRouter returned no text/
  );
});

test("OpenRouter keeps the API key in the auth header and maps chat roles", async () => {
  const originalFetch = globalThis.fetch;
  const oldKey = process.env.OPENROUTER_API_KEY;
  const oldModel = process.env.OPENROUTER_MODEL;
  process.env.OPENROUTER_API_KEY = "test-openrouter-key";
  process.env.OPENROUTER_MODEL = "openai/test-model";
  let observedUrl = "";
  let observedRequest;
  globalThis.fetch = async (url, options) => {
    observedUrl = String(url);
    observedRequest = options;
    return new Response(JSON.stringify({
      choices: [{ message: { content: "Test response" } }],
    }), { status: 200 });
  };

  try {
    const result = await generateOpenRouterText({
      systemInstruction: "Use supplied data only.",
      contents: [
        { role: "user", text: "Question." },
        { role: "model", text: "Prior answer." },
      ],
      maxOutputTokens: 200,
    });
    const requestBody = JSON.parse(observedRequest.body);
    assert.equal(result.text, "Test response");
    assert.equal(result.model, "openai/test-model");
    assert.equal(observedUrl, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(observedUrl.includes("test-openrouter-key"), false);
    assert.equal(observedRequest.headers.Authorization, "Bearer test-openrouter-key");
    assert.deepEqual(requestBody.messages, [
      { role: "system", content: "Use supplied data only." },
      { role: "user", content: "Question." },
      { role: "assistant", content: "Prior answer." },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.OPENROUTER_MODEL;
    else process.env.OPENROUTER_MODEL = oldModel;
  }
});

test("OpenRouter quota errors stay concise and do not expose provider details", async () => {
  const originalFetch = globalThis.fetch;
  const oldKey = process.env.OPENROUTER_API_KEY;
  const oldModel = process.env.OPENROUTER_MODEL;
  process.env.OPENROUTER_API_KEY = "test-openrouter-key";
  process.env.OPENROUTER_MODEL = "openai/test-model";
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: { message: "Quota exceeded: private-provider-detail" },
  }), { status: 429 });

  try {
    await assert.rejects(
      generateOpenRouterText({
        systemInstruction: "Use supplied data only.",
        contents: [{ role: "user", text: "Explain the setup." }],
        maxOutputTokens: 200,
      }),
      (error) => {
        assert.match(error.message, /rate limit or quota is unavailable/);
        assert.doesNotMatch(error.message, /private-provider-detail/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.OPENROUTER_MODEL;
    else process.env.OPENROUTER_MODEL = oldModel;
  }
});
