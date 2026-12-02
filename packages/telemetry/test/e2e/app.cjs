// Exercises every telemetry module and feeds it secrets that must never reach the exporter.
// Started by run.mjs with `--require preload.cjs`, exactly like a real NEXORA service.
const path = require('node:path');
const http = require('node:http');
const t = require(path.join(__dirname, '..', '..', 'dist'));

// Fake values, assembled at runtime so secret scanners do not flag them.
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJyb2xlIjoic2VydmljZV9yb2xlIn0', 'c2lnbmF0dXJlc2lnbmF0dXJl'].join('.');

t.startServiceTelemetry();

(async () => {
  // HTTP server + fetch client so auto-instrumentation produces SERVER/CLIENT spans with URLs.
  const server = http.createServer((req, res) => { t.logger.info('handled request'); res.end('ok'); }).listen(0);
  await new Promise((r) => server.once('listening', r));
  await fetch(`http://127.0.0.1:${server.address().port}/api/auth/callback?code=SECRETCODE123&interval=1h`);

  const feed = new t.FeedHealth('binance', 'BTC-USD', 'websocket', 5000);
  feed.onConnected();
  feed.onTick({ price: 67842.2, exchangeTimeMs: Date.now() });
  feed.onTick({ price: -1, exchangeTimeMs: Date.now() });

  t.recordOrder('received', { side: 'buy', type: 'limit' });
  t.recordOrder('rejected', { side: 'buy', type: 'limit', rejectReason: 'insufficient_balance' });

  const pool = { connect: async () => ({
    query: async (s) => { if (s === 'INSERT') throw Object.assign(new Error(`dup key; conn postgres://svc:SuperSecretPw@db.supabase.co ${JWT}`), { code: '23505' }); },
    release() {},
  }) };
  await t.withDbTransaction(pool, 'order.execute', (c) => c.query('INSERT')).catch(() => {});

  t.securityEvent('auth.login_failed', { userId: 'real-user-uuid-123', clientIp: '203.0.113.7', route: '/api/auth/login', reason: 'invalid_credentials' });

  await t.withSpan('order.submit', { 'user.password': 'hunter2', 'nexora.order.side': 'buy', note: `token ${JWT}` }, async () => {
    t.logger.warn('provider said Bearer abcdefgh12345678 for bob@example.com');
  });

  await t.withGenAiCall({ workflow: 'technical_analysis', provider: 'ollama', model: 'llama3.1:8b' }, async () => ({ value: 'x', inputTokens: 120, outputTokens: 40 }));
  await t.withGenAiCall({ workflow: 'risk_analysis', provider: 'ollama', model: 'llama3.1:8b' }, async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); }).catch(() => {});

  try { t.requireLiveMarketData('market_intelligence', [], 10); } catch { /* expected refusal */ }

  t.reportReconciliation('balance_vs_ledger', { accountsChecked: 2, findings: [{ accountId: 'acct-real-777', ledgerEntryIds: ['le-1'] }] });

  t.setGatewayState('ready', 42);
  await t.withDiscordCommand('price', async () => 'ok');

  server.close();
  setTimeout(() => console.log('app done'), 4000); // let the periodic metric reader export at least once
})();
