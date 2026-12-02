import { ATTR, type CandleInterval, type FeedKind, type FeedStatus, type InvalidReason, type MarketProvider } from './conventions';
import { lazy, meter, safely } from './meter';

export interface Tick { price: number; bid?: number; ask?: number; exchangeTimeMs: number }

export interface FeedSnapshot {
  provider: MarketProvider; symbol: string; kind: FeedKind;
  status: FeedStatus; connected: boolean; lastValidUpdateMs: number | null; ageSeconds: number | null;
}

const feeds = new Map<string, FeedHealth>();
let gaugesRegistered = false;

function registerGauges(): void {
  if (gaugesRegistered) return;
  gaugesRegistered = true;
  safely(() => {
    const m = meter();
    // THE freshness metric: seconds since the last *valid* update (since feed creation if none yet).
    m.createObservableGauge('nexora.market_data.age', { unit: 's', description: 'Seconds since last valid market data update' })
      .addCallback((r) => feeds.forEach((f) => r.observe(f.ageForMetric(), f.attrs())));
    m.createObservableGauge('nexora.market_data.connected', { description: '1 if the exchange connection is open, else 0' })
      .addCallback((r) => feeds.forEach((f) => r.observe(f.connected ? 1 : 0, f.attrs())));
    m.createObservableGauge('nexora.market_data.live', { description: '1 only when connected AND fresh (what the UI may label LIVE)' })
      .addCallback((r) => feeds.forEach((f) => r.observe(f.status() === 'LIVE' ? 1 : 0, f.attrs())));
  });
}

const updates = lazy(() => meter().createCounter('nexora.market_data.updates', { description: 'Valid market data updates received' }));
const invalid = lazy(() => meter().createCounter('nexora.market_data.invalid', { description: 'Market data updates rejected by validation' }));
const disconnects = lazy(() => meter().createCounter('nexora.market_data.disconnects', { description: 'Exchange connection drops' }));
const requests = lazy(() => meter().createCounter('nexora.market_data.provider.requests', { description: 'REST calls to market data providers' }));
const requestDuration = lazy(() => meter().createHistogram('nexora.market_data.provider.request.duration', { unit: 's' }));
const candlesMissing = lazy(() => meter().createCounter('nexora.market_data.candles.missing', { description: 'Expected historical candles that were absent' }));

export class FeedHealth {
  connected = false;
  private lastValidUpdateMs: number | null = null;
  private lastExchangeTimeMs = 0;
  private readonly createdMs = Date.now();

  constructor(
    readonly provider: MarketProvider,
    readonly symbol: string,
    readonly kind: FeedKind,
    /** Max age for LIVE. Set from measured update cadence, e.g. 3x the p99 gap between ticks. */
    readonly liveMaxAgeMs = 5_000,
  ) {
    feeds.set(`${provider}|${symbol}|${kind}`, this);
    registerGauges();
  }

  attrs() { return { [ATTR.marketProvider]: this.provider, [ATTR.marketSymbol]: this.symbol, [ATTR.feedKind]: this.kind }; }

  private connectedSinceMs = 0;

  onConnected(nowMs = Date.now()): void {
    this.connected = true;
    this.connectedSinceMs = nowMs;
  }

  onDisconnected(): void {
    if (this.connected) safely(() => disconnects().add(1, this.attrs()));
    this.connected = false;
  }

  /** Returns false (and records why) when the tick must not be used. */
  onTick(t: Tick, nowMs = Date.now()): boolean {
    const reason = validate(t, this.lastExchangeTimeMs, nowMs);
    if (reason) {
      this.recordInvalid(reason);
      return false;
    }
    this.lastExchangeTimeMs = t.exchangeTimeMs;
    this.lastValidUpdateMs = nowMs;
    safely(() => updates().add(1, this.attrs()));
    return true;
  }

  /** For messages that cannot even be parsed into a Tick (use reason 'schema'). */
  recordInvalid(reason: InvalidReason): void {
    safely(() => invalid().add(1, { ...this.attrs(), [ATTR.invalidReason]: reason }));
  }

  recordRequest(outcome: 'success' | 'error' | 'timeout' | 'rate_limited', durationMs: number): void {
    safely(() => {
      requests().add(1, { ...this.attrs(), [ATTR.outcome]: outcome });
      requestDuration().record(durationMs / 1000, { ...this.attrs(), [ATTR.outcome]: outcome });
    });
  }

  recordMissingCandles(interval: CandleInterval, count: number): void {
    if (count > 0) safely(() => candlesMissing().add(count, { ...this.attrs(), [ATTR.candleInterval]: interval }));
  }

  ageForMetric(nowMs = Date.now()): number { return (nowMs - (this.lastValidUpdateMs ?? this.createdMs)) / 1000; }

  status(nowMs = Date.now()): FeedStatus {
    if (this.kind === 'websocket' && !this.connected) return 'DISCONNECTED';
    if (this.lastValidUpdateMs === null) return 'NO_DATA';
    // After a reconnect, data received on the previous connection never counts as LIVE.
    if (this.kind === 'websocket' && this.lastValidUpdateMs < this.connectedSinceMs) return 'STALE';
    return nowMs - this.lastValidUpdateMs <= this.liveMaxAgeMs ? 'LIVE' : 'STALE';
  }

  snapshot(nowMs = Date.now()): FeedSnapshot {
    return {
      provider: this.provider, symbol: this.symbol, kind: this.kind, status: this.status(nowMs), connected: this.connected,
      lastValidUpdateMs: this.lastValidUpdateMs,
      ageSeconds: this.lastValidUpdateMs === null ? null : (nowMs - this.lastValidUpdateMs) / 1000,
    };
  }
}

export function validate(t: Tick, lastExchangeTimeMs: number, nowMs: number): InvalidReason | null {
  if (![t.price, t.exchangeTimeMs].every(Number.isFinite)) return 'non_finite';
  if (t.price <= 0) return 'non_positive';
  if (t.bid !== undefined && t.ask !== undefined && t.bid > t.ask) return 'crossed_book';
  if (t.exchangeTimeMs > nowMs + 5_000) return 'future_timestamp';
  if (t.exchangeTimeMs < lastExchangeTimeMs) return 'out_of_order';
  return null;
}

/** For /api/health/market-data and the terminal header: the UI shows LIVE only if this says LIVE. */
export function marketDataSnapshot(nowMs = Date.now()): FeedSnapshot[] {
  return [...feeds.values()].map((f) => f.snapshot(nowMs));
}
