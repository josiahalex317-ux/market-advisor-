import { NextRequest, NextResponse } from "next/server.js";
import {
  PAPER_BOT_COOKIE,
  verifyPaperBotSession,
} from "../../lib/paper-bot-auth.ts";
import { isSameOriginRequest } from "../../lib/paper-bot-origin.ts";

export const runtime = "nodejs";

function authorized(request: NextRequest) {
  return verifyPaperBotSession(
    request.cookies.get(PAPER_BOT_COOKIE)?.value
  );
}

function workerConfiguration() {
  const workerUrl = process.env.PAPER_BOT_WORKER_URL;
  const workerSecret = process.env.PAPER_BOT_WORKER_SECRET;
  if (!workerUrl || !workerSecret || workerSecret.length < 32) {
    throw new Error("Paper bot worker connection is not configured.");
  }

  let url: URL;
  try {
    url = new URL(workerUrl);
  } catch {
    throw new Error("PAPER_BOT_WORKER_URL must be a valid absolute URL.");
  }
  const isLocalWorker = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (process.env.NODE_ENV === "production" && isLocalWorker) {
    throw new Error(
      "The deployed app cannot reach a localhost paper worker. Set PAPER_BOT_WORKER_URL to the worker's public HTTPS address."
    );
  }
  if (
    url.protocol !== "https:" &&
    !isLocalWorker
  ) {
    throw new Error("Paper bot worker URL must use HTTPS.");
  }

  return { url: new URL("/control", url), workerSecret };
}

async function workerRequest(
  method: "GET" | "POST",
  enabled?: boolean
) {
  const { url, workerSecret } = workerConfiguration();
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${workerSecret}`,
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: JSON.stringify({ enabled }) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(
        "Paper bot worker timed out. Check that the worker is running and reachable."
      );
    }
    throw new Error(
      "Cannot reach the paper bot worker. Check its public URL, HTTPS setup, and service health."
    );
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error("Paper bot worker returned an invalid response.");
  }

  if (!response.ok) {
    const message =
      data && typeof data === "object" && "error" in data &&
      typeof data.error === "string"
        ? data.error
        : "Paper bot worker request failed.";
    throw new Error(message);
  }
  return data;
}

function errorResponse(error: unknown) {
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "Paper bot worker request failed.",
    },
    { status: 502, headers: { "Cache-Control": "no-store" } }
  );
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: "Dashboard login required." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    return NextResponse.json(await workerRequest("GET"), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: "Dashboard login required." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request." }, { status: 400 });
  }
  if (
    !body ||
    typeof body !== "object" ||
    !("enabled" in body) ||
    typeof body.enabled !== "boolean"
  ) {
    return NextResponse.json(
      { error: "enabled must be a boolean." },
      { status: 400 }
    );
  }

  try {
    return NextResponse.json(await workerRequest("POST", body.enabled), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
