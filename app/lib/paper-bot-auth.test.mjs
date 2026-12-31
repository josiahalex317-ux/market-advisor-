import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPaperBotSession,
  verifyPaperBotPassword,
  verifyPaperBotSession,
} from "./paper-bot-auth.ts";

const originalSessionSecret = process.env.PAPER_BOT_SESSION_SECRET;
const originalPanelPassword = process.env.PAPER_BOT_PANEL_PASSWORD;

function restoreEnvironment() {
  if (originalSessionSecret === undefined) {
    delete process.env.PAPER_BOT_SESSION_SECRET;
  } else {
    process.env.PAPER_BOT_SESSION_SECRET = originalSessionSecret;
  }
  if (originalPanelPassword === undefined) {
    delete process.env.PAPER_BOT_PANEL_PASSWORD;
  } else {
    process.env.PAPER_BOT_PANEL_PASSWORD = originalPanelPassword;
  }
}

test("dashboard sessions verify only with a valid signature and expiry", () => {
  process.env.PAPER_BOT_SESSION_SECRET = "test-session-secret-long-enough-123";
  try {
    const now = 1_700_000_000_000;
    const token = createPaperBotSession(now);
    assert.equal(verifyPaperBotSession(token, now), true);
    assert.equal(verifyPaperBotSession(token, now + 12 * 60 * 60 * 1000), false);
    assert.equal(verifyPaperBotSession(`${token}x`, now), false);
    assert.equal(verifyPaperBotSession("invalid", now), false);
  } finally {
    restoreEnvironment();
  }
});

test("dashboard password accepts the configured value and rejects mismatch", () => {
  process.env.PAPER_BOT_PANEL_PASSWORD = "123";
  try {
    assert.equal(verifyPaperBotPassword("123"), true);
    assert.equal(verifyPaperBotPassword("wrong"), false);
    assert.equal(verifyPaperBotPassword("x".repeat(1025)), false);
  } finally {
    restoreEnvironment();
  }
});
