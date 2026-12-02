// Exchange-specific WebSocket feed definitions: URL, subscribe message and a pure parser.
// A parser returns a Tick, 'ignore' for non-price messages (acks, heartbeats), or null for malformed price messages.
import type { MarketProvider, Tick } from '@nexora/telemetry';

export type ParseResult = Tick | 'ignore' | null;

export interface FeedSpec {
  provider: MarketProvider;
  /** Label used on telemetry and in /status, e.g. BTC-USD (Coinbase) or BTC-USDT (Binance). */
  symbol: string;
  url: string;
  subscribeMessage?: string;
  parse(raw: string): ParseResult;
}

const num = (v: unknown): number => (typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN);

function json(raw: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Coinbase Exchange public `ticker` channel (wss://ws-feed.exchange.coinbase.com). */
export function coinbaseFeed(productId: string, url = 'wss://ws-feed.exchange.coinbase.com'): FeedSpec {
  return {
    provider: 'coinbase',
    symbol: productId,
    url,
    subscribeMessage: JSON.stringify({ type: 'subscribe', product_ids: [productId], channels: ['ticker'] }),
    parse: (raw) => parseCoinbase(raw, productId),
  };
}

export function parseCoinbase(raw: string, productId: string): ParseResult {
  const m = json(raw);
  if (!m) return null;
  if (m.type !== 'ticker') return 'ignore'; // subscriptions, heartbeat, error (logged by the client)
  if (m.product_id !== productId) return 'ignore';
  const exchangeTimeMs = typeof m.time === 'string' ? Date.parse(m.time) : NaN;
  if (m.price === undefined || Number.isNaN(exchangeTimeMs)) return null;
  return { price: num(m.price), bid: num(m.best_bid), ask: num(m.best_ask), exchangeTimeMs };
}

/** Binance spot individual-symbol `@ticker` stream (24h rolling ticker, ~1 update/s). */
export function binanceFeed(pair: string, url?: string): FeedSpec {
  const stream = `${pair.toLowerCase()}@ticker`;
  return {
    provider: 'binance',
    symbol: pair.toUpperCase().replace(/(USDT|USDC|USD|EUR)$/, '-$1'), // BTCUSDT -> BTC-USDT
    url: url ?? `wss://stream.binance.com:9443/ws/${stream}`,
    parse: (raw) => parseBinance(raw, pair.toUpperCase()),
  };
}

export function parseBinance(raw: string, pair: string): ParseResult {
  const m = json(raw);
  if (!m) return null;
  if (m.e !== '24hrTicker') return 'ignore';
  if (m.s !== pair) return 'ignore';
  if (m.c === undefined || typeof m.E !== 'number') return null;
  return { price: num(m.c), bid: num(m.b), ask: num(m.a), exchangeTimeMs: m.E };
}
