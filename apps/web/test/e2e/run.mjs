// End-to-end test of nexora-web: `next start` with the telemetry preload, a fake nexora-market-data worker,
// and a local OTLP receiver standing in for Dash0. Run after `npm run build` (next build).
import http from 'node:http';
import net from 'node:net';
import zlib from 'node:zlib';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, '..', '..');
const req = createRequire(path.join(app, 'package.json'));
const preload = req.resolve('@nexora/telemetry/preload.cjs');
const nextBin = req.resolve('next/dist/bin/next');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

// ---- fake market-data worker ----
const worker = { mode: 'live', traceparents: [] };
const workerServer = http.createServer((rq, rs) => {
  if (rq.headers.traceparent) worker.traceparents.push(rq.headers.traceparent);
  const u = new URL(rq.url, 'http://x');
  const send = (code, body) => { rs.writeHead(code, { 'content-type': 'application/json' }); rs.end(JSON.stringify(body)); };
  const feed = (status, ageSeconds) => ({ provider: 'coinbase', symbol: 'BTC-USD', kind: 'websocket', status, connected: status !== 'DISCONNECTED', ageSeconds });
  if (u.pathname === '/status') {
    if (worker.mode === 'live' || worker.mode === 'live-no-price') return send(200, { status: 'LIVE', feeds: [feed('LIVE', 0.3)] });
    if (worker.mode === 'stale') return send(503, { status: 'STALE', feeds: [feed('STALE', 9.5)] });
  }
  if (u.pathname === '/price') {
    if (worker.mode === 'live') return send(200, { symbol: 'BTC-USD', status: 'LIVE', provider: 'coinbase', price: 67842.2, ageSeconds: 0.3 });
    return send(503, { symbol: 'BTC-USD', status: 'STALE', error: 'no_live_feed' });
  }
  send(404, {});
});
const workerPort = await new Promise((r) => workerServer.listen(0, '127.0.0.1', () => r(workerServer.address().port)));

// ---- OTLP receiver ----
const captured = [];
const rx = http.createServer((rq, rs) => {
  const chunks = [];
  rq.on('data', (c) => chunks.push(c));
  rq.on('end', () => {
    let body = Buffer.concat(chunks);
    if (rq.headers['content-encoding'] === 'gzip') body = zlib.gunzipSync(body);
    captured.push({ path: rq.url, auth: rq.headers.authorization, dataset: rq.headers['dash0-dataset'], body: body.toString('latin1') });
    rs.writeHead(200, { 'content-type': 'application/x-protobuf' }); rs.end();
  });
});
const rxPort = await new Promise((r) => rx.listen(0, '127.0.0.1', () => r(rx.address().port)));

const TOKEN = ['auth', 'FAKEFAKEFAKEFAKE1234'].join('_');
function startNext(port, extraEnv) {
  const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: app,
    env: {
      PATH: process.env.PATH, NEXT_TELEMETRY_DISABLED: '1', NODE_OPTIONS: `--require ${preload}`,
      OTEL_SERVICE_NAME: 'nexora-web', DASH0_AUTH_TOKEN: TOKEN, DASH0_OTEL_COLLECTOR_BASE_URL: `http://127.0.0.1:${rxPort}`,
      OTEL_METRIC_EXPORT_INTERVAL: '1000', OTEL_METRIC_EXPORT_TIMEOUT: '900', MARKET_DATA_STATUS_URL: `http://127.0.0.1:${workerPort}`,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })));
  return { child, exited, out: () => out };
}
async function waitUp(base) {
  for (let i = 0; i < 100; i++) { try { const r = await fetch(`${base}/api/health`); if (r.ok) return true; } catch { /* not yet */ } await sleep(200); }
  return false;
}
const getJson = async (base, p) => { const r = await fetch(base + p); return { code: r.status, body: await r.json() }; };

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

// ---- run 1: development ----
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const dev = startNext(port, { NEXORA_ENV: 'development' });
check('next start comes up with preload', await waitUp(base), dev.out().split('\n').slice(-3).join(' | '));

let r = await getJson(base, '/api/health');
check('/api/health 200', r.code === 200 && r.body.status === 'ok' && r.body.service === 'nexora-web');

worker.mode = 'live';
r = await getJson(base, '/api/health/market-data');
check('worker LIVE -> 200 LIVE with price', r.code === 200 && r.body.status === 'LIVE' && r.body.price?.price === 67842.2, JSON.stringify(r.body));
check('trace context propagated to worker', worker.traceparents.length > 0, `${worker.traceparents.length} traceparent headers`);

await sleep(1_100); worker.mode = 'live-no-price';
r = await getJson(base, '/api/health/market-data');
check('LIVE status but /price refuses -> no price shown', r.body.price === null, JSON.stringify(r.body.price));

await sleep(1_100); worker.mode = 'stale';
r = await getJson(base, '/api/health/market-data');
check('worker STALE -> 503 STALE, no price', r.code === 503 && r.body.status === 'STALE' && r.body.price === null, `${r.code} ${r.body.status}`);

await sleep(1_100); workerServer.close(); workerServer.closeAllConnections();
r = await getJson(base, '/api/health/market-data');
check('worker down -> 503 DISCONNECTED worker_unreachable', r.code === 503 && r.body.status === 'DISCONNECTED' && r.body.error === 'worker_unreachable', JSON.stringify(r.body));

r = await getJson(base, '/api/health/ready');
check('/api/health/ready 200, db not_configured', r.code === 200 && r.body.db === 'not_configured' && r.body.marketData === 'worker_unreachable', JSON.stringify(r.body));

const page = await fetch(`${base}/`);
const html = await page.text();
check('page renders header', page.status === 200 && html.includes('NEXORA') && html.includes('Institutional Terminal'));
check('server-rendered badge says CHECKING, not LIVE', html.includes('BTC/USD FEED: CHECKING') && !html.includes('REAL-TIME'));
for (const fake of ['0.12ms', '98.8%', '$67,482.50', '$250,000.00', 'AUDIT-LIVE-SECURE', '2FA OK']) check(`mockup value absent: ${fake}`, !html.includes(fake));
check('SEO description present', html.includes('Bitcoin paper-trading terminal'));

const robotsDev = await (await fetch(`${base}/robots.txt`)).text();
check('dev robots.txt disallows all', /Disallow: \/\s*$/m.test(robotsDev), robotsDev.replace(/\n/g, ' '));

await fetch(`${base}/api/health?code=SECRETWEB123&interval=1h`);
await sleep(2_500); // span + metric export
dev.child.kill('SIGTERM');
const ex = await Promise.race([dev.exited, sleep(10_000).then(() => ({ code: 'timeout' }))]);
check('SIGTERM -> exits', ex.code !== 'timeout', JSON.stringify(ex));
await sleep(300);

const traces = captured.filter((c) => c.path === '/v1/traces').map((c) => c.body).join('\n');
const metrics = captured.filter((c) => c.path === '/v1/metrics').map((c) => c.body).join('\n');
const all = captured.map((c) => c.body).join('\n');
check('traces exported', traces.length > 0);
check('metrics exported', metrics.length > 0);
check('Dash0 headers on export', captured.length > 0 && captured.every((c) => c.auth === `Bearer ${TOKEN}` && c.dataset === 'nexora-development'));
check('service.name nexora-web', all.includes('nexora-web'));
check('route span /api/health/market-data', traces.includes('/api/health/market-data'));
check('client span to worker /status', traces.includes('/status'));
check('http.server.request.duration metric', metrics.includes('http.server.request.duration'));
check('allowlisted query kept', traces.includes('interval=1h'));
check('not exported: SECRETWEB123', !all.includes('SECRETWEB123'), (() => { const i = all.indexOf('SECRETWEB123'); return i < 0 ? '' : JSON.stringify(all.slice(Math.max(0, i - 160), i + 20).replace(/[^\x20-\x7e]/g, '.')); })());
check('not exported: auth token', !all.includes(TOKEN));
check('no distribution errors', !/Initialization failed|telemetry disabled/.test(dev.out()));

// ---- run 2: production on a public URL -> indexable ----
const port2 = await freePort();
const base2 = `http://127.0.0.1:${port2}`;
const prod = startNext(port2, { NEXORA_ENV: 'production', NEXORA_SITE_URL: 'https://nexora.example.com', DASH0_AUTH_TOKEN: '', DASH0_OTEL_COLLECTOR_BASE_URL: '' });
check('starts without Dash0 credentials', await waitUp(base2));
const robotsProd = await (await fetch(`${base2}/robots.txt`)).text();
check('prod robots.txt allows and lists sitemap', robotsProd.includes('Allow: /') && robotsProd.includes('Disallow: /api/') && robotsProd.includes('Sitemap: https://nexora.example.com/sitemap.xml'), robotsProd.replace(/\n/g, ' '));
const sitemap = await (await fetch(`${base2}/sitemap.xml`)).text();
check('prod sitemap lists site root', sitemap.includes('<loc>https://nexora.example.com/</loc>'));
prod.child.kill('SIGTERM');
await Promise.race([prod.exited, sleep(10_000)]);

rx.close();
const failed = results.filter((x) => !x.ok);
for (const x of results) console.log(`${x.ok ? 'PASS' : 'FAIL'}  ${x.name}${x.detail && !x.ok ? `  (${x.detail})` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('\nnext output (tail):\n' + dev.out().split('\n').slice(-20).join('\n'));
process.exit(failed.length ? 1 : 0);
