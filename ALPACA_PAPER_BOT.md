# Alpaca paper bot setup

The app's Alpaca integration is deliberately paper-only. The worker's trading
URL is hard-coded to `https://paper-api.alpaca.markets`; it has no live endpoint
or live-trading switch. Keep API credentials in the worker's server environment,
never in browser code, `NEXT_PUBLIC_*` variables, source control, or chat.

## What the worker does

- Starts disabled. Open the dashboard and explicitly start automatic paper
  entries.
- Scans the nine crypto pairs listed in `scripts/alpaca-paper-worker.mjs` using
  closed one-minute Coinbase candles.
- Looks for the closed-candle liquidity sweep/retest setup, EMA20/EMA50
  pullback reclaim, and RSI14 recross rules implemented in
  `app/lib/paper-signals.ts`.
- Requires fresh scanner data with no candle gaps. It ignores SHORT signals
  because Alpaca spot crypto does not support short selling.
- Uses market paper orders, a maximum $5,000 notional per entry, at most three
  concurrent account positions, and a $25 daily account-equity drawdown lock.
  The daily baseline is recorded at the worker's first cycle of each UTC day.
  These limits are constants in the worker, not UI-editable fields.
- Uses the signal candle's low/high as the EMA/RSI stop and the 1R level as its
  target. Liquidity setups use the scanner's stop and 1R target.
- Checks positions once per minute and submits a market close when Alpaca's
  current crypto price crosses a monitored level. Pausing the bot prevents new
  entries but does not stop exit monitoring.

Alpaca crypto spot does not support native bracket orders. Therefore, stop and
target exits depend on the worker being online; a worker outage means levels
will not be monitored until it returns. This is a paper simulation, not a
guaranteed fill, backtest, or live-trading system. Coinbase signal prices and
Alpaca paper execution/mark prices can differ.

## Deploy the Next app and worker

The project has no existing hosting or persistent database configuration. Run
the app and worker as two services on a host that supports long-running Node.js
processes. Use **one worker instance only** and attach persistent storage for
its state file; do not run this worker on an ephemeral serverless function.
Use Node.js 20.9 or later and HTTPS for public service URLs.

### Next app environment

Set these server-side environment variables for the Next app:

```text
PAPER_BOT_APP_ORIGIN=https://<your-public-app-host>
PAPER_BOT_WORKER_URL=https://<your-worker-host>
PAPER_BOT_WORKER_SECRET=<same random secret configured on the worker>
```

For a Vercel deployment, `PAPER_BOT_WORKER_URL` must be the worker service's
public HTTPS URL. `localhost` refers to the Vercel function itself, not the
machine running the worker, so a localhost URL will fail with a connection
error. The worker must run continuously on a separate host with persistent
storage.

For local development, omit `PAPER_BOT_APP_ORIGIN`; the app validates the
request host and forwarded proxy headers. In production, set it to the exact
public origin used in the browser. Ensure the reverse proxy overwrites
`X-Forwarded-Host` and `X-Forwarded-Proto`.

Generate the worker secret locally with a password manager or a cryptographically
secure generator, for example `openssl rand -hex 32`. Set it only in the hosting
provider's secret settings or an ignored local `.env.local` file.
`PAPER_BOT_PANEL_PASSWORD` protects the dashboard's account/status and
bot controls. Configure it for the Next app and use a strong unique password
before exposing the app publicly. `PAPER_BOT_SESSION_SECRET` is optional; when
unset, the app derives a separate session-signing key from the worker secret.
In Vercel, add `PAPER_BOT_PANEL_PASSWORD` under Project Settings → Environment
Variables and redeploy after changing it. The dashboard reports when this
variable is missing; a password mismatch returns an explicit login error.
For local development, set the requested password in `.env.local` and restart
the app after changing environment variables.

### Worker environment

Set these server-side environment variables on the worker service:

```text
APCA_API_KEY_ID=<Alpaca paper-account key ID>
APCA_API_SECRET_KEY=<Alpaca paper-account secret key>
PAPER_BOT_WORKER_SECRET=<same random secret configured on the Next app>
PAPER_BOT_STATE_PATH=/path/on/persistent-volume/alpaca-paper-state.json
PAPER_BOT_MARKET_DATA_URL=https://<your-next-app-host>
PAPER_BOT_PORT=8787
```

Use API credentials generated for the Alpaca **paper** account. The worker
rejects non-HTTPS market-data URLs except localhost and exposes only a basic
health response without authentication; its account data and controls require
the shared worker secret. The Next app keeps that secret server-side, but its
account/status and bot-control routes also require the dashboard's signed
session, created after the user enters `PAPER_BOT_PANEL_PASSWORD`. Do not remove
that login from a public deployment: it protects account details and the ability
to start or pause automated paper entries.

Install dependencies and build/deploy the Next app using the host's normal
Node.js deployment flow. On the separate always-on worker service, install the
same project dependencies and run:

```sh
npm run worker:alpaca-paper
```

The worker's `/health` endpoint returns only `{ "ok": true, "mode": "paper" }`.
After both services are healthy, open the Alpaca panel, enter the configured
dashboard password, and start the bot. The account/status and control API
requires a valid dashboard session; login and logout requests also validate
the request origin. Check the worker activity and managed-exit list before
leaving it unattended. Use TLS.

An invalid worker state file stops startup. A missing file creates a new,
disabled state and warns that existing account positions are not being managed;
inspect the Alpaca account and restore the worker's saved state before
re-enabling after any storage loss. Back up the state file securely along with
the paper account's activity records; it contains order IDs and strategy/exit
metadata, but no Alpaca API credentials.
