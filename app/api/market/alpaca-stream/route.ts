import { NextResponse } from "next/server";
import { isAlpacaStockSymbol } from "../../../lib/market-data";
import { getAlpacaCredentials } from "../../../lib/providers/alpaca-market-data";

export const runtime = "nodejs";

const ALPACA_STREAM_URL = "wss://stream.data.alpaca.markets/v2/iex";

export async function GET(request: Request) {
  const searchParams = new URL(request.url).searchParams;
  const symbolsParam = searchParams.get("symbols");
  const symbols = symbolsParam === null
    ? [searchParams.get("symbol") || "AAPL"]
    : [...new Set(symbolsParam.split(",").map((symbol) => symbol.trim()).filter(Boolean))];
  if (symbols.length === 0 || !symbols.every(isAlpacaStockSymbol)) {
    return NextResponse.json(
      { error: "One or more Alpaca stock symbols are unsupported." },
      { status: 400 }
    );
  }

  let credentials: ReturnType<typeof getAlpacaCredentials>;
  try {
    credentials = getAlpacaCredentials();
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error
          ? error.message
          : "Alpaca stock data credentials are unavailable.",
      },
      { status: 503 }
    );
  }

  const encoder = new TextEncoder();
  let socket: WebSocket | null = null;
  let keepAlive: ReturnType<typeof setInterval> | null = null;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;

  function closeStream() {
    if (closed) return;
    closed = true;
    if (keepAlive !== null) clearInterval(keepAlive);
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    try {
      controllerRef?.close();
    } catch {
      // The client may have closed the stream first.
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      const send = (payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(payload)}\n\n`)
          );
        } catch {
          closeStream();
        }
      };

      send({ kind: "status", message: "Connecting to Alpaca IEX" });
      keepAlive = setInterval(() => {
        if (!closed) {
          try {
            controller.enqueue(encoder.encode(": keepalive\n\n"));
          } catch {
            closeStream();
          }
        }
      }, 15_000);

      try {
        socket = new WebSocket(ALPACA_STREAM_URL);
        socket.addEventListener("open", () => {
          socket?.send(JSON.stringify({
            action: "auth",
            key: credentials.keyId,
            secret: credentials.secretKey,
          }));
        });
        socket.addEventListener("message", (event) => {
          let frames: unknown;
          try {
            frames = JSON.parse(String(event.data));
          } catch {
            console.warn("Ignoring malformed Alpaca stream frame.");
            return;
          }

          if (!Array.isArray(frames)) return;
          for (const frame of frames) {
            if (!frame || typeof frame !== "object" || Array.isArray(frame)) continue;
            const message = frame as Record<string, unknown>;

            if (message.T === "success" && message.msg === "authenticated") {
              socket?.send(JSON.stringify({
                action: "subscribe",
                trades: symbols,
              }));
            } else if (message.T === "subscription") {
              send({ kind: "status", message: "Alpaca IEX live trades connected" });
            } else if (message.T === "error") {
              send({ kind: "error", message: "Alpaca rejected the stock data connection." });
              closeStream();
            } else if (
              message.T === "t" &&
              typeof message.S === "string" &&
              symbols.some((symbol) => symbol === message.S) &&
              typeof message.t === "string" &&
              typeof message.p === "number" &&
              typeof message.s === "number"
            ) {
              send({
                kind: "trade",
                symbol: message.S,
                time: message.t,
                price: message.p,
                size: message.s,
              });
            }
          }
        });
        socket.addEventListener("error", () => {
          send({ kind: "error", message: "Alpaca IEX stream connection failed." });
          closeStream();
        });
        socket.addEventListener("close", () => {
          if (!closed) {
            send({ kind: "status", message: "Alpaca IEX stream disconnected" });
            closeStream();
          }
        });
      } catch {
        send({ kind: "error", message: "Could not open Alpaca IEX stream." });
        closeStream();
      }

      request.signal.addEventListener("abort", closeStream, { once: true });
    },
    cancel() {
      closeStream();
    },
  });

  return new Response(stream, {
    headers: {
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}
