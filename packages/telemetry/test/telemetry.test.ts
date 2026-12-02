import { describe, expect, test } from 'bun:test';
import {
  FeedHealth, MarketDataUnavailableError, classifyPgError, pseudonymize, reportReconciliation,
  requireLiveMarketData, safeAttributes, scrubText, withDbTransaction, type ClientLike,
} from '../src';

const FAKE_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJlc2lnbmF0dXJl';
// Assembled at runtime so secret scanners do not flag this obviously fake test value.
const FAKE_DISCORD = ['MTIzNDU2Nzg5MDEyMzQ1Njc4OTAx', 'GaBcDe', 'abcdefghijklmnopqrstuvwxyz0123'].join('.');

describe('privacy', () => {
  test('pseudonyms are stable, kind-scoped and do not contain the raw id', () => {
    const a = pseudonymize('usr', 'user-42');
    expect(a).toBe(pseudonymize('usr', 'user-42'));
    expect(a).not.toContain('user-42');
    expect(a).not.toBe(pseudonymize('acct', 'user-42'));
    expect(a).toMatch(/^usr_[0-9a-f]{20}$/);
  });

  test('sensitive keys are dropped, pseudonyms kept', () => {
    const out = safeAttributes({
      'user.password': 'hunter2', 'nexora.account.balance': 1000, 'user.email': 'a@b.co',
      'supabase.service_role': 'x', 'gen_ai.input.messages': '[...]', 'enduser.pseudo.id': 'usr_abc',
      'nexora.order.side': 'buy',
    });
    expect(Object.keys(out).sort()).toEqual(['enduser.pseudo.id', 'nexora.order.side']);
  });

  test('secret values are scrubbed wherever they appear', () => {
    const s = scrubText(`auth ${FAKE_JWT} bot ${FAKE_DISCORD} Bearer abcdefgh12345678 postgres://svc:pw@db.x.supabase.co:5432/postgres mail bob@example.com sb_secret_abcdefghijkl`);
    for (const leaked of [FAKE_JWT, FAKE_DISCORD, 'abcdefgh12345678', 'svc:pw', 'bob@example.com', 'sb_secret_abcdefghijkl']) {
      expect(s).not.toContain(leaked);
    }
    expect(safeAttributes({ 'error.message': `bad token ${FAKE_JWT}` })['error.message']).toBe('bad token [REDACTED]');
  });
});

describe('market data freshness', () => {
  test('LIVE only when connected and fresh; invalid ticks never refresh', () => {
    const f = new FeedHealth('binance', 'BTC-USD', 'websocket', 5_000);
    const t0 = Date.now();
    expect(f.status(t0)).toBe('DISCONNECTED');
    f.onConnected(t0);
    expect(f.status(t0)).toBe('NO_DATA');
    expect(f.onTick({ price: 67_842.2, bid: 67_842, ask: 67_842.5, exchangeTimeMs: t0 }, t0)).toBe(true);
    expect(f.status(t0 + 1_000)).toBe('LIVE');
    expect(f.onTick({ price: NaN, exchangeTimeMs: t0 + 2_000 }, t0 + 2_000)).toBe(false);
    expect(f.onTick({ price: 1, bid: 2, ask: 1, exchangeTimeMs: t0 + 2_000 }, t0 + 2_000)).toBe(false);
    expect(f.status(t0 + 6_000)).toBe('STALE');
    f.onDisconnected();
    expect(f.status(t0 + 6_000)).toBe('DISCONNECTED');
    // Reconnected: old data is not LIVE until a new valid tick arrives on this connection.
    f.onConnected(t0 + 6_100);
    expect(f.status(t0 + 6_200)).toBe('STALE');
    expect(f.onTick({ price: 67_900, exchangeTimeMs: t0 + 6_300 }, t0 + 6_300)).toBe(true);
    expect(f.status(t0 + 6_400)).toBe('LIVE');
  });

  test('AI refuses to run on non-live or stale data', () => {
    const f = new FeedHealth('coinbase', 'BTC-USD', 'websocket', 5_000);
    expect(() => requireLiveMarketData('technical_analysis', [f.snapshot()], 10)).toThrow(MarketDataUnavailableError);
    f.onConnected();
    const now = Date.now();
    f.onTick({ price: 67_000, exchangeTimeMs: now }, now);
    expect(() => requireLiveMarketData('technical_analysis', [f.snapshot(now + 500)], 10)).not.toThrow();
    expect(() => requireLiveMarketData('technical_analysis', [f.snapshot(now + 60_000)], 10)).toThrow(/feed_not_live/);
  });
});

describe('database + ledger', () => {
  const fakePool = (failOn?: { sql: string; code: string }) => {
    const log: string[] = [];
    let released = false;
    const client: ClientLike = {
      async query(sql) { log.push(sql); if (failOn && sql === failOn.sql) throw Object.assign(new Error('dup'), { code: failOn.code }); return {}; },
      release() { released = true; },
    };
    return { pool: { connect: async () => client }, log, released: () => released };
  };

  test('commit path', async () => {
    const p = fakePool();
    const r = await withDbTransaction(p.pool, 'order.execute', async (c) => { await c.query('INSERT ...'); return 7; });
    expect(r).toBe(7);
    expect(p.log).toEqual(['BEGIN', 'INSERT ...', 'COMMIT']);
    expect(p.released()).toBe(true);
  });

  test('duplicate rolls back, is classified, and re-throws the original error', async () => {
    const p = fakePool({ sql: 'INSERT ...', code: '23505' });
    const err = await withDbTransaction(p.pool, 'ledger.post', async (c) => c.query('INSERT ...')).catch((e) => e);
    expect(err.code).toBe('23505');
    expect(err.nexoraErrorType).toBe('duplicate');
    expect(p.log).toEqual(['BEGIN', 'INSERT ...', 'ROLLBACK']);
    expect(p.released()).toBe(true);
  });

  test('pg error classification', () => {
    expect(classifyPgError({ code: '40001' })).toBe('conflict');
    expect(classifyPgError({ code: '57014' })).toBe('timeout');
    expect(classifyPgError({ message: 'timeout exceeded when trying to connect' })).toBe('pool_exhausted');
    expect(classifyPgError({ code: 'ECONNREFUSED' })).toBe('connection');
    expect(classifyPgError({ code: '23503' })).toBe('constraint');
  });

  test('reconciliation reporting never throws', () => {
    expect(() => reportReconciliation('balance_vs_ledger', { accountsChecked: 3, findings: [{ accountId: 'acct-1', ledgerEntryIds: ['le-9'] }] })).not.toThrow();
    expect(() => reportReconciliation('ledger_vs_trades', { accountsChecked: 0, findings: [], error: new Error('x') })).not.toThrow();
  });
});
