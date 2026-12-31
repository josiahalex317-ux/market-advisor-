import { NextRequest, NextResponse } from "next/server";
import {
  createPaperBotSession,
  PAPER_BOT_COOKIE,
  PAPER_BOT_SESSION_SECONDS,
  verifyPaperBotPassword,
} from "../../../lib/paper-bot-auth";
import { isSameOriginRequest } from "../../../lib/paper-bot-origin";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(
    { passwordConfigured: Boolean(process.env.PAPER_BOT_PANEL_PASSWORD) },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (!process.env.PAPER_BOT_PANEL_PASSWORD) {
    return NextResponse.json(
      { error: "Set PAPER_BOT_PANEL_PASSWORD in the server environment." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request." }, { status: 400 });
  }

  const password =
    body && typeof body === "object" && "password" in body &&
    typeof body.password === "string"
      ? body.password
      : "";
  if (!verifyPaperBotPassword(password)) {
    return NextResponse.json(
      { error: "Incorrect dashboard password." },
      { status: 401 }
    );
  }

  let token: string;
  try {
    token = createPaperBotSession();
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Paper dashboard session is not configured.",
      },
      { status: 503 }
    );
  }

  const response = NextResponse.json(
    { authenticated: true },
    { headers: { "Cache-Control": "no-store" } }
  );
  response.cookies.set(PAPER_BOT_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/paper-bot",
    maxAge: PAPER_BOT_SESSION_SECONDS,
  });
  return response;
}

export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const response = NextResponse.json(
    { authenticated: false },
    { headers: { "Cache-Control": "no-store" } }
  );
  response.cookies.set(PAPER_BOT_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/paper-bot",
    maxAge: 0,
  });
  return response;
}
