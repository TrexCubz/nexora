# nexora-web

Next.js 16 app for the NEXORA terminal. Server telemetry goes through `@nexora/telemetry` (service `nexora-web`);
browser telemetry through the Dash0 Web SDK (service `nexora-web-browser`).

## Run

```sh
npm install && npm run build     # from the repository root (builds telemetry, market-data and web)
npm start --workspace @nexora/web
```

`npm start` / `npm run dev` set `OTEL_SERVICE_NAME=nexora-web` and `NODE_OPTIONS=--require @nexora/telemetry/preload.cjs`,
so the SDK starts before Next.js. The Dash0 variables from `/.env.example` must be in the **process environment**:
the preload runs before Next.js reads its own `.env` files. Without them the app runs with telemetry disabled.

This needs a Node server (`next start` in a container or VM). Serverless platforms that cannot pass `NODE_OPTIONS`
to the runtime will run the app without server telemetry.

## Routes

| Route | Purpose |
|---|---|
| `GET /api/health` | Liveness: `200 {status:"ok"}` while the server runs. Synthetic check for "application unavailable". |
| `GET /api/health/ready` | `503` only when a configured database is down. Reports `db` (`up` / `down` / `not_configured`) and the market data state. |
| `GET /api/health/market-data` | Feed state from `MARKET_DATA_STATUS_URL`: `200` only when a feed is LIVE, else `503`. Price only when LIVE. |
| `/robots.txt`, `/sitemap.xml` | Indexable only when `NEXORA_ENV=production` and `NEXORA_SITE_URL` is set; everything else disallows crawling. |

`MARKET_DATA_STATUS_URL` stays server-side; the browser only calls `/api/health/market-data`.
Responses from the worker are cached for 1 s so header polling does not fan out.

## Header

`components/TerminalHeader.tsx` is the Stitch `<header>` with its markup and classes unchanged; the Tailwind theme in
`app/stitch-theme.css` is generated from the Stitch config. Bound values:

| Header item | Source |
|---|---|
| `BTC/USD FEED: …` badge | `/api/health/market-data`, polled every 2 s. Says `REAL-TIME (LIVE …)` only for a LIVE `BTC-USD` feed; otherwise `STALE`, `CONNECTED, NO DATA YET`, `DISCONNECTED`, `UNAVAILABLE` or `NOT CONFIGURED`. `CHECKING…` before the first answer. |
| BTC/USD price, `DATA AGE` | The LIVE price from the worker; `—` otherwise. |
| `DB` | `/api/health/ready`, polled every 10 s. |

Values with no data source yet (24h volume, dominance, halving, gas, balances, user, session, Ollama) show `—`
or `NOT MONITORED` instead of the mockup's numbers. They get bound as the services behind them are built.

## Browser monitoring (Dash0 Web SDK)

`components/BrowserTelemetry.tsx` starts `@dash0/sdk-web` when `NEXT_PUBLIC_DASH0_WEB_ENDPOINT` and
`NEXT_PUBLIC_DASH0_WEB_AUTH_TOKEN` are set **at build time** (Next.js inlines `NEXT_PUBLIC_*` values into the bundle).

- That token is public by design. Create a separate Dash0 auth token with only the **Ingesting** permission,
  limited to the environment's dataset. Never reuse `DASH0_AUTH_TOKEN`.
- Query strings and URL fragments are replaced with `REDACTED` before sending (auth codes, `#access_token=`).
- Session replay is off (the SDK records only when a recorder is provided).
- Same-origin `fetch` calls carry trace context, so browser requests link to `nexora-web` server traces.

## Search engines

Set `NEXORA_SITE_URL=https://your-domain` and `NEXORA_ENV=production` on the production deployment. `NEXORA_SITE_URL`
is also used at build time for absolute Open Graph URLs, so set it for the production build too.
After deploying, submit `https://your-domain/sitemap.xml` in Google Search Console and Bing Webmaster Tools.

## Tests

```sh
npm test           # header status rules (bun)
npm run test:e2e   # next start + preload against a fake market-data worker and a local OTLP receiver
```
