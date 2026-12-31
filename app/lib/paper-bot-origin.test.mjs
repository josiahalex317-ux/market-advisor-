import assert from "node:assert/strict";
import { test } from "node:test";
import { isSameOriginRequest } from "./paper-bot-origin.ts";

test("origin check accepts the browser origin forwarded by the trusted proxy", () => {
  delete process.env.PAPER_BOT_APP_ORIGIN;
  const request = new Request("http://next-internal:3000/api/paper-bot", {
    method: "POST",
    headers: {
      origin: "https://market.example",
      host: "next-internal:3000",
      "x-forwarded-host": "market.example",
      "x-forwarded-proto": "https",
    },
  });

  assert.equal(isSameOriginRequest(request), true);

  const mismatched = new Request("http://next-internal:3000/api/paper-bot", {
    method: "POST",
    headers: {
      origin: "https://attacker.example",
      host: "next-internal:3000",
      "x-forwarded-host": "market.example",
      "x-forwarded-proto": "https",
    },
  });
  assert.equal(isSameOriginRequest(mismatched), false);
});

test("origin check can use the configured public application origin", () => {
  process.env.PAPER_BOT_APP_ORIGIN = "https://market.example/";
  const request = new Request("http://next-internal:3000/api/paper-bot", {
    method: "POST",
    headers: { origin: "https://market.example" },
  });

  assert.equal(isSameOriginRequest(request), true);
  delete process.env.PAPER_BOT_APP_ORIGIN;
});
