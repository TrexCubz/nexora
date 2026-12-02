# @nexora/telemetry

Shared Dash0 / OpenTelemetry instrumentation for every NEXORA service.

## Start-up

Every Node process loads the Dash0 distribution before application code:

```sh
OTEL_SERVICE_NAME=nexora-web NODE_OPTIONS="--require @nexora/telemetry/preload.cjs" node node_modules/next/dist/bin/next start
```

`preload.cjs` builds the Dash0 exporter headers from `DASH0_AUTH_TOKEN` + `DASH0_DATASET`, sets
`service.namespace=nexora`, `deployment.environment.name` and `nexora.trading.mode=paper`, and disables telemetry
(the app keeps running) when credentials are missing. See `/.env.example`.

## Services

| Process | `service.name` |
|---|---|
| Next.js (UI, API routes, paper trading engine, AI orchestration) | `nexora-web` |
| Exchange WebSocket worker | `nexora-market-data` |
| Discord bot | `nexora-discord` |
| Browser (`@dash0/sdk-web`, separate ingest-only token) | `nexora-web-browser` |

Dashboards and alerts key on metric names, not `service.name`, so modules can be split into
`nexora-trading-engine` / `nexora-ai` later without changing them.

## Rules

- Metric attributes take values only from the enums in `src/conventions.ts`. IDs go on spans/logs, never metrics.
- People and accounts appear only as HMAC pseudonyms (`pseudonymize`), keyed by `NEXORA_TELEMETRY_PSEUDONYM_KEY`.
- Amounts, balances, prompts, completions, headers and credentials are never sent. Pass every custom attribute set
  through `safeAttributes`; any blocked value increments `nexora.telemetry.redactions`.
- AI workflows call `requireLiveMarketData` before any market-dependent prompt and surface "data unavailable"
  instead of letting the model fill gaps.
- Ledger reconciliation is read-only: `reportReconciliation` emits metrics and audit logs; humans decide on fixes.
- Market data is shown as LIVE only when `FeedHealth.status()` returns `LIVE` (connected AND fresh).
- Query-string values on auto-instrumented HTTP and `fetch` spans are replaced with `REDACTED` (e.g. Supabase
  `?code=`), except parameters listed in `NEXORA_TELEMETRY_SAFE_QUERY_PARAMS`
  (default `interval,limit,symbol,timeframe,page,from,to`). The same scrubbing is applied at the tracer level to
  spans created by frameworks (Next.js puts the raw URL in `http.target`). If either cannot be installed, the
  preload disables telemetry (or tracing) rather than export unredacted URLs.

## Modules

| File | Provides |
|---|---|
| `preload.cjs` | Distribution start-up and Dash0 exporter config |
| `src/conventions.ts` | Service names, attribute keys, allowed values |
| `src/privacy.ts` | `pseudonymize`, `safeAttributes`, `scrubText`, `recordSafeException` |
| `src/tracing.ts` | `withSpan`, `currentTraceId` |
| `src/logger.ts` | pino logger with redaction, `logEvent` |
| `src/market-data.ts` | `FeedHealth` (freshness, connection, invalid ticks), `marketDataSnapshot` |
| `src/trading.ts` | order counters, `withDbTransaction`, `reportReconciliation` |
| `src/ai.ts` | `withGenAiCall`, `recordFallback`, `requireLiveMarketData`, `monitorOllama` |
| `src/security.ts` | `securityEvent` |
| `src/discord.ts` | `setGatewayState`, `withDiscordCommand` |
| `src/index.ts` | `startServiceTelemetry` (heartbeat, crash logging) |

## Test

```sh
npm install && npm run typecheck && npm test
npm run test:e2e   # real Dash0 distribution -> local OTLP receiver: signals, headers, resource, redaction, no-credentials mode
```
