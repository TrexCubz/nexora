// End-to-end export test: real @dash0/opentelemetry distribution -> local OTLP/HTTP receiver.
// Usage: npm run build && npm run test:e2e
// Checks that traces, metrics and logs arrive with Dash0 headers and NEXORA resource attributes,
// that every expected metric/span/log exists, that no secret or raw identifier is exported,
// and that the app still runs (and exports nothing) without credentials.
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.join(here, '..', '..');
const TOKEN = ['auth', 'FAKEFAKEFAKEFAKE1234'].join('_');

function startReceiver() {
  const captured = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = Buffer.concat(chunks);
      if (req.headers['content-encoding'] === 'gzip') body = zlib.gunzipSync(body);
      captured.push({ path: req.url, auth: req.headers.authorization, dataset: req.headers['dash0-dataset'], body: body.toString('latin1') });
      res.writeHead(200, { 'content-type': 'application/x-protobuf' });
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, captured, port: server.address().port })));
}

function runApp(env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--require', path.join(pkg, 'preload.cjs'), path.join(here, 'app.cjs')], {
      env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

// ---- run 1: credentials present ----
const rx = await startReceiver();
const run1 = await runApp({
  NEXORA_ENV: 'development', OTEL_SERVICE_NAME: 'nexora-trading-engine', DASH0_AUTH_TOKEN: TOKEN,
  DASH0_OTEL_COLLECTOR_BASE_URL: `http://127.0.0.1:${rx.port}`, OTEL_METRIC_EXPORT_INTERVAL: '1500', OTEL_METRIC_EXPORT_TIMEOUT: '1000',
  NEXORA_TELEMETRY_PSEUDONYM_KEY: 'test-key',
});
await new Promise((r) => setTimeout(r, 500));
const reqs = rx.captured;
const by = (p) => reqs.filter((r) => r.path === p);
const all = reqs.map((r) => r.body).join('\n');

check('app exits cleanly', run1.code === 0 && run1.out.includes('app done'), `exit ${run1.code}`);
check('no distribution errors', !/Initialization failed|telemetry disabled/.test(run1.out));
for (const p of ['/v1/traces', '/v1/metrics', '/v1/logs']) check(`${p} exported`, by(p).length > 0, `${by(p).length} requests`);
check('auth header built from DASH0_AUTH_TOKEN', reqs.length > 0 && reqs.every((r) => r.auth === `Bearer ${TOKEN}`));
check('Dash0-Dataset header', reqs.length > 0 && reqs.every((r) => r.dataset === 'nexora-development'));
for (const s of ['nexora-trading-engine', 'service.namespace', 'deployment.environment.name', 'development', 'nexora.trading.mode', 'paper', 'dash0-nodejs']) {
  check(`resource attribute ${s}`, all.includes(s));
}
for (const m of [
  'nexora.market_data.age', 'nexora.market_data.connected', 'nexora.market_data.live', 'nexora.market_data.invalid',
  'nexora.trading.orders', 'nexora.trading.duplicate_attempts', 'nexora.db.transactions', 'nexora.db.transaction.duration',
  'nexora.ledger.discrepancies', 'nexora.ledger.reconciliation.runs', 'gen_ai.client.operation.duration', 'gen_ai.client.token.usage',
  'nexora.ai.stale_input_refusals', 'nexora.security.events', 'nexora.telemetry.redactions', 'nexora.service.heartbeat',
  'nexora.discord.commands', 'nexora.discord.gateway.connected', 'http.server.request.duration',
]) check(`metric ${m}`, by('/v1/metrics').some((r) => r.body.includes(m)));
for (const s of ['db.transaction order.execute', 'order.submit', 'chat llama3.1:8b', 'discord.command price', '/api/auth/callback']) {
  check(`span ${s}`, by('/v1/traces').some((r) => r.body.includes(s)));
}
check('allowlisted query param kept', all.includes('interval=1h'));
for (const s of ['ledger.discrepancy', 'security.auth.login_failed', 'human review required', 'handled request']) {
  check(`log ${s}`, by('/v1/logs').some((r) => r.body.includes(s)));
}
check('error.type=duplicate', all.includes('duplicate'));
check('error.type=provider_unavailable', all.includes('provider_unavailable'));

const secrets = ['eyJhbGciOiJIUzI1NiJ9', 'SuperSecretPw', 'hunter2', 'real-user-uuid-123', '203.0.113.7', 'bob@example.com',
  'abcdefgh12345678', 'acct-real-777', TOKEN, 'SECRETCODE123'];
for (const s of secrets) {
  const where = reqs.filter((r) => r.body.includes(s)).map((r) => r.path);
  check(`not exported: ${s}`, where.length === 0, where.join(','));
}
rx.server.close();

// ---- run 2: no credentials -> telemetry off, app unaffected ----
const rx2 = await startReceiver();
const run2 = await runApp({ NEXORA_ENV: 'development', OTEL_SERVICE_NAME: 'nexora-trading-engine', DASH0_OTEL_COLLECTOR_BASE_URL: `http://127.0.0.1:${rx2.port}` });
await new Promise((r) => setTimeout(r, 500));
check('without token: app still runs', run2.code === 0 && run2.out.includes('app done'), `exit ${run2.code}`);
check('without token: nothing exported', rx2.captured.length === 0, `${rx2.captured.length} requests`);
check('without token: warning printed', run2.out.includes('telemetry disabled'));
rx2.server.close();

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
