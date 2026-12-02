# nexora-market-data

Long-running worker that holds the exchange WebSocket connections, validates every tick, and serves the
feed state the web app and Dash0 synthetic checks read. All telemetry goes through `@nexora/telemetry`.

## Run

```sh
npm install && npm run build                  # from the repository root
OTEL_SERVICE_NAME=nexora-market-data npm start --workspace @nexora/market-data
```

`npm start` runs `node --require @nexora/telemetry/preload.cjs dist/index.js`, so the Dash0 variables from
`/.env.example` must be in the process environment. Without them the worker runs with telemetry disabled.

## Feeds

| Entry in `MARKET_DATA_FEEDS` | Endpoint | Channel | Telemetry symbol |
|---|---|---|---|
| `coinbase:BTC-USD` | `wss://ws-feed.exchange.coinbase.com` | `ticker` (subscribe message) | `BTC-USD` |
| `binance:BTCUSDT` | `wss://stream.binance.com:9443/ws/btcusdt@ticker` | 24h rolling ticker, ~1 update/s | `BTC-USDT` |

Binance quotes USDT, not USD, so it is labelled `BTC-USDT` and `/price?symbol=BTC-USD` never returns it.

## Endpoints

| Path | Response |
|---|---|
| `GET /status` | `200` when at least one feed is LIVE, else `503`. Body: `{ status, checkedAt, feeds[] }` |
| `GET /price?symbol=BTC-USD` | `200` with the freshest LIVE tick, else `503` with the feed status. Never returns a stale price. |
| `GET /healthz` | `200` while the process runs (liveness only) |

A feed is **LIVE** only when its socket is connected, it has received a valid tick **on the current connection**,
and that tick is younger than `MARKET_DATA_LIVE_MAX_AGE_MS`. Otherwise it is `STALE`, `NO_DATA` or `DISCONNECTED`.

## Behaviour

- Reconnects with exponential backoff and jitter (1 s doubling to 30 s).
- Silence watchdog: an open socket that sends nothing for `MARKET_DATA_SILENCE_RECONNECT_MS` is closed and reconnected
  (half-open connections never fire `close`).
- Ticks are rejected when non-numeric, non-positive, crossed (bid > ask), timestamped in the future, out of order,
  or malformed (`schema`); each rejection increments `nexora.market_data.invalid{nexora.market.invalid_reason}`.

## Configuration

| Variable | Default |
|---|---|
| `MARKET_DATA_FEEDS` | `coinbase:BTC-USD,binance:BTCUSDT` |
| `MARKET_DATA_LIVE_MAX_AGE_MS` | `5000` (set from the measured tick cadence) |
| `MARKET_DATA_SILENCE_RECONNECT_MS` | `30000` |
| `MARKET_DATA_STATUS_HOST` / `MARKET_DATA_STATUS_PORT` | `127.0.0.1` / `8081` |
| `MARKET_DATA_COINBASE_WS_URL` / `MARKET_DATA_BINANCE_WS_URL` | exchange defaults (override for tests or proxies) |

## Telemetry

Metrics: `nexora.market_data.age`, `.connected`, `.live`, `.updates`, `.invalid`, `.disconnects`, `nexora.service.heartbeat`.
Logs: `feed connected`, `feed disconnected`, `feed silent; reconnecting`, `feed returned an error message`.

## Tests

```sh
npm test            # parsers, reconnect, watchdog, /status and /price (fake sockets)
npm run test:e2e    # real worker + preload against a local WebSocket server and OTLP receiver
```

The tests use local servers; the live Coinbase and Binance endpoints have not been exercised yet.
