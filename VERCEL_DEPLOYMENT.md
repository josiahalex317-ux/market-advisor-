# Deploying to Vercel

## Deploy the app

1. Make sure the app source (`app/`), `package.json`, `package-lock.json`, and
   deployment files are committed and pushed. Vercel can only deploy files
   present in the connected Git repository.
2. Sign in to [Vercel](https://vercel.com), choose **Add New → Project**, and
   import the GitHub repository.
3. Keep the project root at the repository root. Vercel detects Next.js and
   uses the existing `npm run build` script; no custom output directory is
   needed.
4. If you want OpenRouter-powered chat and news summaries, add
   `OPENROUTER_API_KEY` under **Project Settings → Environment Variables**.
   `OPENROUTER_MODEL` is optional and defaults to `openai/gpt-4o-mini`. These
   values must remain server-side; do not use `NEXT_PUBLIC_` names for secrets.
   Without the OpenRouter key, the app uses its local analysis fallback.
5. Deploy. Vercel creates a hosted URL and automatically builds future
   deployments when changes are pushed to the connected Git repository.

The variable names in [.env.example](./.env.example) are a template, not
credentials. Add only the values you need in Vercel's environment-variable
settings, then redeploy for changes to take effect.

## Use your own domain

In the Vercel project, open **Settings → Domains**, add a domain you own, and
follow the DNS records Vercel displays at your domain registrar. Once Vercel
verifies the DNS configuration, it provisions HTTPS for the domain. You do not
need to add a domain-specific file to this repository.

If you also connect the optional paper worker, set `PAPER_BOT_APP_ORIGIN` to
the exact final origin, for example `https://market.example.com`, in the
Vercel production environment. Redeploy after setting it.

## Optional Alpaca paper worker

Vercel hosts the Next.js app, but it does not provide the always-running
process and persistent disk required by the Alpaca paper worker. Deploy that
worker separately on a host with a persistent volume, run one worker instance,
and configure the app's `PAPER_BOT_WORKER_URL` and
`PAPER_BOT_WORKER_SECRET` in Vercel. Set `PAPER_BOT_PANEL_PASSWORD` to a strong,
unique password before enabling the panel. `PAPER_BOT_WORKER_URL` must be the
worker's public HTTPS URL, not `localhost`; Vercel cannot reach a worker running
on your computer. Keep Alpaca paper-account API keys on the worker host only;
never add them to Vercel or browser-visible environment variables.

See [ALPACA_PAPER_BOT.md](./ALPACA_PAPER_BOT.md) for the worker's required
environment variables, setup, and operational limitations.
