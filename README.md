# MARKET ADVISOR AI

A Next.js market-analysis dashboard starter.

## Run locally / in GitHub Codespaces

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open the forwarded port 3000. The dashboard renders immediately; market data connects independently.

## Live data

The browser subscribes to Coinbase Exchange's public BTC-USD ticker WebSocket. This starter uses real ticker updates, not a candlestick feed. It does not yet calculate or issue liquidity-sweep/BOS/FVG signals.

## AI

Add your OpenAI API key to `.env.local` (server-side only):

```env
OPENAI_API_KEY=your_key_here
OPENAI_MODEL=gpt-4.1-mini
```

Restart `npm run dev` after changing environment variables. Never put the key in a `NEXT_PUBLIC_` variable or commit `.env.local`.

## Voice

The Voice Input button uses browser speech recognition where supported. Full two-way, interruptible realtime voice is not included in this starter.

## Trading safety

No broker is connected. No orders are placed. This app is analysis-only.
