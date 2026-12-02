// Server-only client for the nexora-market-data worker (MARKET_DATA_STATUS_URL).
// Coalesces requests for 1 s so header polling from many browsers does not fan out to the worker.
import 'server-only';
import type { FeedSnapshot, MarketDataHealth } from './feed-label';

const CACHE_MS = 1_000;
const TIMEOUT_MS = 2_000;
let cached: { at: number; value: Promise<MarketDataHealth> } | null = null;

async function getJson(url: string): Promise<{ code: number; body: any }> {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { code: res.status, body: await res.json() };
}

async function load(baseUrl: string): Promise<MarketDataHealth> {
  const base = baseUrl.replace(/\/$/, '');
  let status: { code: number; body: any };
  try {
    status = await getJson(`${base}/status`);
  } catch {
    return { status: 'DISCONNECTED', feeds: [], price: null, error: 'worker_unreachable' };
  }
  const overall = status.body?.status;
  if (!['LIVE', 'STALE', 'NO_DATA', 'DISCONNECTED'].includes(overall) || !Array.isArray(status.body?.feeds)) {
    return { status: 'DISCONNECTED', feeds: [], price: null, error: 'bad_response' };
  }
  const feeds: FeedSnapshot[] = status.body.feeds.map((f: any) => ({
    provider: String(f.provider), symbol: String(f.symbol), status: f.status, ageSeconds: typeof f.ageSeconds === 'number' ? f.ageSeconds : null,
  }));

  let price: MarketDataHealth['price'] = null;
  if (overall === 'LIVE') {
    try {
      const p = await getJson(`${base}/price?symbol=BTC-USD`);
      if (p.code === 200 && p.body?.status === 'LIVE' && typeof p.body.price === 'number') {
        price = { symbol: 'BTC-USD', price: p.body.price, provider: String(p.body.provider), ageSeconds: p.body.ageSeconds ?? null };
      }
    } catch { /* price stays null: never show a number we could not confirm */ }
  }
  return { status: overall, feeds, price };
}

export function getMarketDataHealth(now = Date.now()): Promise<MarketDataHealth> {
  const baseUrl = process.env.MARKET_DATA_STATUS_URL;
  if (!baseUrl) return Promise.resolve({ status: 'DISCONNECTED', feeds: [], price: null, error: 'not_configured' });
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  const value = load(baseUrl);
  cached = { at: now, value };
  return value;
}
