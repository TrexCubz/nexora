import { describe, expect, test } from 'bun:test';
import type { AddressInfo } from 'node:net';
import { parseBinance, parseCoinbase, binanceFeed, coinbaseFeed } from '../src/feeds';
import { FeedClient, type SocketLike } from '../src/feed-client';
import { createStatusServer, overallStatus } from '../src/status-server';
import { loadConfig } from '../src/config';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  sent: string[] = [];
  closed = false;
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; }
  open() { this.onopen?.({}); }
  emit(obj: unknown) { this.onmessage?.({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) }); }
  drop(code = 1006) { this.onclose?.({ code }); }
}

const cbTick = (price: number, product = 'BTC-USD') => ({
  type: 'ticker', product_id: product, price: String(price), best_bid: String(price - 0.1), best_ask: String(price + 0.1), time: new Date().toISOString(),
});

describe('parsers', () => {
  test('coinbase ticker, acks and malformed', () => {
    const msg = { type: 'ticker', product_id: 'BTC-USD', price: '67842.20', best_bid: '67842.10', best_ask: '67842.30', time: '2026-12-02T17:00:00.000Z' };
    expect(parseCoinbase(JSON.stringify(msg), 'BTC-USD')).toEqual({ price: 67842.2, bid: 67842.1, ask: 67842.3, exchangeTimeMs: Date.parse(msg.time) });
    expect(parseCoinbase(JSON.stringify({ type: 'subscriptions', channels: [] }), 'BTC-USD')).toBe('ignore');
    expect(parseCoinbase(JSON.stringify(cbTick(1, 'ETH-USD')), 'BTC-USD')).toBe('ignore');
    expect(parseCoinbase('not json', 'BTC-USD')).toBeNull();
    expect(parseCoinbase(JSON.stringify({ type: 'ticker', product_id: 'BTC-USD' }), 'BTC-USD')).toBeNull();
  });

  test('binance 24h ticker', () => {
    const msg = { e: '24hrTicker', E: 1_700_000_000_000, s: 'BTCUSDT', c: '67842.20', b: '67842.10', a: '67842.30' };
    expect(parseBinance(JSON.stringify(msg), 'BTCUSDT')).toEqual({ price: 67842.2, bid: 67842.1, ask: 67842.3, exchangeTimeMs: 1_700_000_000_000 });
    expect(parseBinance(JSON.stringify({ result: null, id: 1 }), 'BTCUSDT')).toBe('ignore');
    expect(parseBinance(JSON.stringify({ e: '24hrTicker', s: 'BTCUSDT' }), 'BTCUSDT')).toBeNull();
    expect(binanceFeed('btcusdt').symbol).toBe('BTC-USDT');
    expect(binanceFeed('btcusdt').url).toBe('wss://stream.binance.com:9443/ws/btcusdt@ticker');
  });

  test('config defaults and validation', () => {
    const c = loadConfig({});
    expect(c.feeds.map((f) => `${f.provider}:${f.symbol}`)).toEqual(['coinbase:BTC-USD', 'binance:BTC-USDT']);
    expect(c.statusHost).toBe('127.0.0.1');
    expect(() => loadConfig({ MARKET_DATA_FEEDS: 'kraken:XBTUSD' })).toThrow(/Unsupported/);
  });
});

describe('feed client', () => {
  test('connect, subscribe, LIVE, invalid ticks, disconnect and reconnect', async () => {
    FakeSocket.all = [];
    const client = new FeedClient(coinbaseFeed('TEST-A', 'ws://fake'), {
      liveMaxAgeMs: 1_000, silenceReconnectMs: 60_000, initialBackoffMs: 10, maxBackoffMs: 20,
      createSocket: (u) => new FakeSocket(u),
    });
    client.start();
    const s1 = FakeSocket.all[0];
    expect(client.health.status()).toBe('DISCONNECTED');
    s1.open();
    expect(JSON.parse(s1.sent[0])).toMatchObject({ type: 'subscribe', product_ids: ['TEST-A'], channels: ['ticker'] });
    expect(client.health.status()).toBe('NO_DATA');
    s1.emit({ type: 'ticker', product_id: 'TEST-A', price: 'abc', time: new Date().toISOString() }); // non_finite
    s1.emit('garbage');                                                                               // schema
    expect(client.health.status()).toBe('NO_DATA');
    s1.emit(cbTick(67_000, 'TEST-A'));
    expect(client.health.status()).toBe('LIVE');
    expect(client.latest()?.price).toBe(67_000);
    s1.drop();
    expect(client.health.status()).toBe('DISCONNECTED');
    await sleep(40);
    expect(FakeSocket.all.length).toBe(2); // reconnected
    FakeSocket.all[1].open();
    expect(client.health.status()).toBe('STALE'); // previous connection's tick is not LIVE
    FakeSocket.all[1].emit(cbTick(67_010, 'TEST-A'));
    expect(client.health.status()).toBe('LIVE');
    client.stop();
    expect(client.health.status()).toBe('DISCONNECTED');
    await sleep(40);
    expect(FakeSocket.all.length).toBe(2); // no reconnect after stop
  });

  test('silence watchdog forces a reconnect', async () => {
    FakeSocket.all = [];
    const client = new FeedClient(coinbaseFeed('TEST-B', 'ws://fake'), {
      liveMaxAgeMs: 1_000, silenceReconnectMs: 300, initialBackoffMs: 10, maxBackoffMs: 20,
      createSocket: (u) => new FakeSocket(u),
    });
    client.start();
    FakeSocket.all[0].open();
    await sleep(700);
    expect(FakeSocket.all[0].closed).toBe(true);
    expect(FakeSocket.all.length).toBeGreaterThanOrEqual(2);
    client.stop();
  });
});

describe('status server', () => {
  test('/status, /price and /healthz never report LIVE without a fresh connected feed', async () => {
    FakeSocket.all = [];
    const client = new FeedClient(coinbaseFeed('TEST-C', 'ws://fake'), {
      liveMaxAgeMs: 300, silenceReconnectMs: 60_000, createSocket: (u) => new FakeSocket(u),
    });
    client.start();
    const server = createStatusServer([client]).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const get = async (p: string) => { const r = await fetch(base + p); return { code: r.status, body: await r.json() as any }; };

    expect((await get('/healthz')).code).toBe(200);
    let price = await get('/price?symbol=TEST-C');
    expect(price.code).toBe(503);
    expect(price.body.status).toBe('DISCONNECTED');

    FakeSocket.all[0].open();
    FakeSocket.all[0].emit(cbTick(68_000, 'TEST-C'));
    const st = await get('/status');
    expect(st.code).toBe(200);
    expect(st.body.status).toBe('LIVE');
    price = await get('/price?symbol=test-c');
    expect(price.code).toBe(200);
    expect(price.body).toMatchObject({ symbol: 'TEST-C', status: 'LIVE', provider: 'coinbase', price: 68_000 });

    await sleep(400); // older than liveMaxAgeMs
    price = await get('/price?symbol=TEST-C');
    expect(price.code).toBe(503);
    expect(price.body.status).toBe('STALE');
    expect((await get('/price?symbol=NOPE')).body.error).toBe('unknown_symbol');
    expect((await get('/nope')).code).toBe(404);

    client.stop();
    server.close();
  });

  test('overall status prefers LIVE, then STALE', () => {
    expect(overallStatus(['DISCONNECTED', 'LIVE'])).toBe('LIVE');
    expect(overallStatus(['DISCONNECTED', 'STALE'])).toBe('STALE');
    expect(overallStatus([])).toBe('NO_DATA');
  });
});
