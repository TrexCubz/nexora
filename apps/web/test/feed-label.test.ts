import { describe, expect, test } from 'bun:test';
import { feedBadge, formatAge, formatUsd, type MarketDataHealth } from '../lib/feed-label';

const h = (feeds: MarketDataHealth['feeds'], extra: Partial<MarketDataHealth> = {}): MarketDataHealth => ({
  status: feeds.some((f) => f.status === 'LIVE') ? 'LIVE' : 'DISCONNECTED', feeds, price: null, ...extra,
});

describe('feed badge never claims LIVE without a LIVE BTC-USD feed', () => {
  test('unknown, not configured, unreachable', () => {
    expect(feedBadge(null)).toEqual({ text: 'BTC/USD FEED: CHECKING…', tone: 'neutral', pulse: false });
    expect(feedBadge(h([], { error: 'not_configured' })).text).toBe('BTC/USD FEED: NOT CONFIGURED');
    expect(feedBadge(h([], { error: 'worker_unreachable' })).tone).toBe('down');
  });

  test('live lists only live providers and the freshest age', () => {
    const b = feedBadge(h([
      { provider: 'coinbase', symbol: 'BTC-USD', status: 'LIVE', ageSeconds: 0.42 },
      { provider: 'kraken', symbol: 'BTC-USD', status: 'STALE', ageSeconds: 30 },
      { provider: 'binance', symbol: 'BTC-USDT', status: 'LIVE', ageSeconds: 0.1 },
    ]));
    expect(b).toEqual({ text: 'BTC/USD FEED: REAL-TIME (LIVE COINBASE WS: 420ms)', tone: 'live', pulse: true });
  });

  test('a LIVE BTC-USDT feed alone does not make BTC/USD live', () => {
    const b = feedBadge(h([{ provider: 'binance', symbol: 'BTC-USDT', status: 'LIVE', ageSeconds: 0.1 }]));
    expect(b.tone).toBe('down');
    expect(b.text).not.toContain('LIVE');
  });

  test('stale, no data, disconnected', () => {
    expect(feedBadge(h([{ provider: 'coinbase', symbol: 'BTC-USD', status: 'STALE', ageSeconds: 12.3 }])).text).toBe('BTC/USD FEED: STALE (LAST UPDATE 12.3s AGO)');
    expect(feedBadge(h([{ provider: 'coinbase', symbol: 'BTC-USD', status: 'NO_DATA', ageSeconds: null }])).tone).toBe('warn');
    expect(feedBadge(h([{ provider: 'coinbase', symbol: 'BTC-USD', status: 'DISCONNECTED', ageSeconds: null }])).text).toBe('BTC/USD FEED: DISCONNECTED');
  });

  test('formatting', () => {
    expect(formatAge(null)).toBe('—');
    expect(formatAge(75)).toBe('1m');
    expect(formatUsd(67842.2)).toBe('$67,842.20');
    expect(formatUsd(undefined)).toBe('—');
  });
});
