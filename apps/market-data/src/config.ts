import { binanceFeed, coinbaseFeed, type FeedSpec } from './feeds';

export interface WorkerConfig {
  feeds: FeedSpec[];
  liveMaxAgeMs: number;
  silenceReconnectMs: number;
  statusHost: string;
  statusPort: number;
}

const int = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * MARKET_DATA_FEEDS: comma list of provider:instrument, default "coinbase:BTC-USD,binance:BTCUSDT".
 * MARKET_DATA_COINBASE_WS_URL / MARKET_DATA_BINANCE_WS_URL override endpoints (tests, proxies).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const list = (env.MARKET_DATA_FEEDS ?? 'coinbase:BTC-USD,binance:BTCUSDT').split(',').map((s) => s.trim()).filter(Boolean);
  const feeds = list.map((entry) => {
    const [provider, instrument] = entry.split(':');
    if (provider === 'coinbase' && instrument) return coinbaseFeed(instrument, env.MARKET_DATA_COINBASE_WS_URL);
    if (provider === 'binance' && instrument) return binanceFeed(instrument, env.MARKET_DATA_BINANCE_WS_URL);
    throw new Error(`Unsupported MARKET_DATA_FEEDS entry "${entry}" (use coinbase:<product> or binance:<PAIR>)`);
  });
  return {
    feeds,
    liveMaxAgeMs: int(env.MARKET_DATA_LIVE_MAX_AGE_MS, 5_000),
    silenceReconnectMs: int(env.MARKET_DATA_SILENCE_RECONNECT_MS, 30_000),
    statusHost: env.MARKET_DATA_STATUS_HOST ?? '127.0.0.1',
    statusPort: int(env.MARKET_DATA_STATUS_PORT, 8081),
  };
}
