// HTTP endpoints the web app and Dash0 synthetic checks read. Nothing here reports LIVE unless FeedHealth says so.
//   GET /status          200 when at least one feed is LIVE, otherwise 503. Body: { status, feeds[] }
//   GET /price?symbol=X  200 with the freshest LIVE tick for symbol X, otherwise 503 (never a stale price)
//   GET /healthz         200 while the process is running (liveness only)
import http from 'node:http';
import { marketDataSnapshot, type FeedStatus } from '@nexora/telemetry';
import type { FeedClient } from './feed-client';

const ORDER: FeedStatus[] = ['LIVE', 'STALE', 'NO_DATA', 'DISCONNECTED'];

export function overallStatus(statuses: FeedStatus[]): FeedStatus {
  if (statuses.length === 0) return 'NO_DATA';
  return ORDER.find((s) => statuses.includes(s)) ?? 'DISCONNECTED';
}

function send(res: http.ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function createStatusServer(clients: FeedClient[]): http.Server {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method !== 'GET') return send(res, 405, { error: 'method_not_allowed' });

    if (url.pathname === '/healthz') return send(res, 200, { status: 'ok' });

    if (url.pathname === '/status') {
      const feeds = marketDataSnapshot();
      const status = overallStatus(feeds.map((f) => f.status));
      return send(res, status === 'LIVE' ? 200 : 503, { status, checkedAt: new Date().toISOString(), feeds });
    }

    if (url.pathname === '/price') {
      const symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
      const now = Date.now();
      const matching = clients.filter((c) => c.spec.symbol === symbol);
      const live = matching
        .map((c) => ({ c, snap: c.health.snapshot(now), tick: c.latest() }))
        .filter((x) => x.snap.status === 'LIVE' && x.tick)
        .sort((a, b) => (a.snap.ageSeconds ?? Infinity) - (b.snap.ageSeconds ?? Infinity));
      if (live.length === 0) {
        const status = overallStatus(matching.map((c) => c.health.status(now)));
        return send(res, 503, { symbol, status, error: matching.length ? 'no_live_feed' : 'unknown_symbol' });
      }
      const { c, snap, tick } = live[0];
      return send(res, 200, {
        symbol, status: 'LIVE', provider: c.spec.provider, price: tick!.price, bid: tick!.bid, ask: tick!.ask,
        exchangeTime: new Date(tick!.exchangeTimeMs).toISOString(), ageSeconds: snap.ageSeconds,
      });
    }

    return send(res, 404, { error: 'not_found' });
  });
}
