// Pure mapping from market-data status to what the terminal header may show.
// Rule: the header says LIVE / REAL-TIME only when the worker reports a LIVE feed. Everything else is explicit.

export type FeedStatus = 'LIVE' | 'STALE' | 'NO_DATA' | 'DISCONNECTED' | 'CHECKING';

export interface FeedSnapshot {
  provider: string;
  symbol: string;
  status: Exclude<FeedStatus, 'CHECKING'>;
  ageSeconds: number | null;
}

export interface MarketDataHealth {
  status: Exclude<FeedStatus, 'CHECKING'>;
  feeds: FeedSnapshot[];
  price: { symbol: string; price: number; provider: string; ageSeconds: number | null } | null;
  error?: 'not_configured' | 'worker_unreachable' | 'bad_response';
}

export interface FeedBadge {
  text: string;
  tone: 'live' | 'warn' | 'down' | 'neutral';
  pulse: boolean;
}

export function formatAge(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  if (seconds < 1) return `${Math.round(seconds * 1000)}ms`;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h`;
}

const providerName = (p: string) => p.toUpperCase();

export function feedBadge(h: MarketDataHealth | null): FeedBadge {
  if (!h) return { text: 'BTC/USD FEED: CHECKING…', tone: 'neutral', pulse: false };
  if (h.error === 'not_configured') return { text: 'BTC/USD FEED: NOT CONFIGURED', tone: 'down', pulse: false };
  if (h.error === 'worker_unreachable' || h.error === 'bad_response') return { text: 'BTC/USD FEED: UNAVAILABLE (MARKET DATA SERVICE UNREACHABLE)', tone: 'down', pulse: false };

  const usd = h.feeds.filter((f) => f.symbol === 'BTC-USD');
  const live = usd.filter((f) => f.status === 'LIVE');
  if (live.length > 0) {
    const freshest = Math.min(...live.map((f) => f.ageSeconds ?? Infinity));
    return { text: `BTC/USD FEED: REAL-TIME (LIVE ${live.map((f) => providerName(f.provider)).join('/')} WS: ${formatAge(freshest)})`, tone: 'live', pulse: true };
  }
  const stale = usd.filter((f) => f.status === 'STALE');
  if (stale.length > 0) {
    const freshest = Math.min(...stale.map((f) => f.ageSeconds ?? Infinity));
    return { text: `BTC/USD FEED: STALE (LAST UPDATE ${formatAge(freshest)} AGO)`, tone: 'warn', pulse: false };
  }
  if (usd.some((f) => f.status === 'NO_DATA')) return { text: 'BTC/USD FEED: CONNECTED, NO DATA YET', tone: 'warn', pulse: false };
  return { text: 'BTC/USD FEED: DISCONNECTED', tone: 'down', pulse: false };
}

export function formatUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
