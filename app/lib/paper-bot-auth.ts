import { createHmac, timingSafeEqual } from "node:crypto";

export const PAPER_BOT_COOKIE = "ma-paper-bot-session";
export const PAPER_BOT_SESSION_SECONDS = 12 * 60 * 60;

function sessionKey() {
  const configuredSecret = process.env.PAPER_BOT_SESSION_SECRET;
  if (configuredSecret) {
    if (configuredSecret.length < 32) {
      throw new Error("PAPER_BOT_SESSION_SECRET must be at least 32 characters.");
    }
    return configuredSecret;
  }

  const workerSecret = process.env.PAPER_BOT_WORKER_SECRET;
  if (!workerSecret || workerSecret.length < 32) {
    throw new Error(
      "Set PAPER_BOT_SESSION_SECRET or a 32-character PAPER_BOT_WORKER_SECRET."
    );
  }
  return createHmac("sha256", workerSecret)
    .update("market-advisor-paper-dashboard-session-v1")
    .digest();
}

function secureEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function signature(expiresAt: string) {
  return createHmac("sha256", sessionKey())
    .update(expiresAt)
    .digest("base64url");
}

export function createPaperBotSession(now = Date.now()) {
  const expiresAt = String(
    Math.floor(now / 1000) + PAPER_BOT_SESSION_SECONDS
  );
  return `${expiresAt}.${signature(expiresAt)}`;
}

export function verifyPaperBotSession(
  token: string | undefined,
  now = Date.now()
) {
  if (!token) return false;
  const [expiresAt, suppliedSignature, extra] = token.split(".");
  if (!expiresAt || !suppliedSignature || extra !== undefined) return false;
  const expiry = Number(expiresAt);
  if (!Number.isInteger(expiry) || expiry <= Math.floor(now / 1000)) return false;

  try {
    return secureEqual(signature(expiresAt), suppliedSignature);
  } catch {
    return false;
  }
}

export function verifyPaperBotPassword(password: string) {
  const expected = process.env.PAPER_BOT_PANEL_PASSWORD;
  if (!expected || password.length > 1024) return false;
  return secureEqual(expected, password);
}
