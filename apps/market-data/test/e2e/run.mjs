// End-to-end test of nexora-market-data: real worker process (with the telemetry preload) against a local
// WebSocket server speaking the Coinbase ticker format, and a local OTLP receiver standing in for Dash0.
// Usage: npm run test:e2e   (from apps/market-data, after the telemetry package is built)
import http from 'node:http';
import net from 'node:net';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, '..', '..');
const preload = createRequire(path.join(app, 'package.json')).resolve('@nexora/telemetry/preload.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

// ---- minimal RFC 6455 server: handshake + unmasked text frames out, ignores client frames ----
function startWsServer() {
  const sockets = new Set();
  let connections = 0;
  const server = http.createServer();
  server.on('upgrade', (req, socket) => {
    const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.on('data', () => {});
    socket.on('error', () => {});
    sockets.add(socket);
    connections += 1;
    socket.on('close', () => sockets.delete(socket));
  });
  const send = (obj) => {
    const payload = Buffer.from(JSON.stringify(obj));
    const header = payload.length < 126 ? Buffer.from([0x81, payload.length]) : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255]);
    for (const s of sockets) s.write(Buffer.concat([header, payload]));
  };
  const dropAll = () => { for (const s of sockets) s.destroy(); };
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, send, dropAll, port: server.address().port, open: () => sockets.size, connections: () => connections })));
}

function startReceiver() {
  const captured = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = Buffer.concat(chunks);
      if (req.headers['content-encoding'] === 'gzip') body = zlib.gunzipSync(body);
      captured.push({ path: req.url, body: body.toString('latin1') });
      res.writeHead(200, { 'content-type': 'application/x-protobuf' });
      res.end();
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, captured, port: server.address().port })));
}

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });
const tick = (price) => ({ type: 'ticker', product_id: 'BTC-USD', price: String(price), best_bid: String(price), best_ask: String(price + 1), time: new Date().toISOString() });

const ws = await startWsServer();
const rx = await startReceiver();
const statusPort = await freePort();
const base = `http://127.0.0.1:${statusPort}`;
const get = async (p) => { try { const r = await fetch(base + p); return { code: r.status, body: await r.json() }; } catch { return { code: 0, body: {} }; } };

const worker = spawn(process.execPath, ['--require', preload, path.join(app, 'dist', 'index.js')], {
  env: {
    PATH: process.env.PATH, NEXORA_ENV: 'development', OTEL_SERVICE_NAME: 'nexora-market-data',
    DASH0_AUTH_TOKEN: ['auth', 'FAKEFAKEFAKEFAKE1234'].join('_'), DASH0_OTEL_COLLECTOR_BASE_URL: `http://127.0.0.1:${rx.port}`,
    OTEL_METRIC_EXPORT_INTERVAL: '1000', OTEL_METRIC_EXPORT_TIMEOUT: '900',
    MARKET_DATA_FEEDS: 'coinbase:BTC-USD', MARKET_DATA_COINBASE_WS_URL: `ws://127.0.0.1:${ws.port}`,
    MARKET_DATA_LIVE_MAX_AGE_MS: '1000', MARKET_DATA_SILENCE_RECONNECT_MS: '4000', MARKET_DATA_STATUS_PORT: String(statusPort),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
worker.stdout.on('data', (d) => { out += d; });
worker.stderr.on('data', (d) => { out += d; });
const exited = new Promise((r) => worker.on('exit', (code, signal) => r({ code, signal })));

// 1. connected, no ticks yet
for (let i = 0; i < 50 && ws.open() === 0; i++) await sleep(100);
await sleep(300);
let s = await get('/status');
check('connects to exchange socket', ws.open() === 1);
check('no ticks yet -> 503 NO_DATA', s.code === 503 && s.body.status === 'NO_DATA', `${s.code} ${s.body.status}`);

// 2. streaming -> LIVE
for (let i = 0; i < 5; i++) { ws.send(tick(67_840 + i)); await sleep(100); }
s = await get('/status');
let p = await get('/price?symbol=BTC-USD');
check('streaming -> 200 LIVE', s.code === 200 && s.body.status === 'LIVE', `${s.code} ${s.body.status}`);
check('/price returns latest live price', p.code === 200 && p.body.price === 67_844 && p.body.provider === 'coinbase', JSON.stringify(p.body));

// 3. invalid + malformed messages do not change the price
ws.send({ ...tick(-5) });
ws.send({ type: 'ticker', product_id: 'BTC-USD', price: '67850', best_bid: '67900', best_ask: '67800', time: new Date().toISOString() }); // crossed
ws.send({ type: 'ticker', product_id: 'BTC-USD' }); // schema
await sleep(200);
p = await get('/price?symbol=BTC-USD');
check('invalid ticks rejected', p.code === 200 && p.body.price === 67_844, `price ${p.body.price}`);

// 4. silence longer than live window -> STALE, /price refuses
await sleep(1_300);
s = await get('/status');
p = await get('/price?symbol=BTC-USD');
check('silent feed -> 503 STALE', s.code === 503 && s.body.status === 'STALE', `${s.code} ${s.body.status}`);
check('/price refuses stale data', p.code === 503 && p.body.status === 'STALE', `${p.code} ${p.body.status}`);

// 5. exchange drops connection -> DISCONNECTED, then automatic reconnect; LIVE only after a new tick
ws.dropAll();
await sleep(150);
s = await get('/status');
check('dropped socket -> DISCONNECTED', s.body.status === 'DISCONNECTED', s.body.status);
for (let i = 0; i < 40 && ws.open() === 0; i++) await sleep(100);
await sleep(200);
s = await get('/status');
check('reconnects automatically', ws.connections() >= 2 && ws.open() === 1, `connections ${ws.connections()}`);
check('reconnected without new tick -> not LIVE', s.body.status === 'STALE', s.body.status);
ws.send(tick(67_900));
await sleep(150);
s = await get('/status');
check('new tick after reconnect -> LIVE', s.code === 200 && s.body.status === 'LIVE', s.body.status);

// 6. silence watchdog: open socket but no messages for > 4 s -> client closes and reconnects
const before = ws.connections();
await sleep(5_500);
check('silence watchdog reconnects', ws.connections() > before, `connections ${before} -> ${ws.connections()}`);

// 7. graceful shutdown + exported telemetry
await sleep(1_200); // one more metric export
worker.kill('SIGTERM');
const ex = await Promise.race([exited, sleep(8_000).then(() => ({ code: 'timeout' }))]);
check('SIGTERM -> clean exit', ex.code === 0, JSON.stringify(ex));
await sleep(300);

const metrics = rx.captured.filter((r) => r.path === '/v1/metrics').map((r) => r.body).join('\n');
const logs = rx.captured.filter((r) => r.path === '/v1/logs').map((r) => r.body).join('\n');
for (const m of ['nexora.market_data.age', 'nexora.market_data.connected', 'nexora.market_data.live', 'nexora.market_data.updates',
  'nexora.market_data.invalid', 'nexora.market_data.disconnects', 'nexora.service.heartbeat']) check(`metric ${m}`, metrics.includes(m));
for (const r of ['non_positive', 'crossed_book', 'schema']) check(`invalid_reason ${r}`, metrics.includes(r));
check('resource service.name nexora-market-data', metrics.includes('nexora-market-data'));
for (const l of ['feed connected', 'feed disconnected', 'feed silent; reconnecting', 'market data status server listening']) check(`log "${l}"`, logs.includes(l));
check('no distribution errors', !/Initialization failed|telemetry disabled/.test(out));

ws.server.close(); rx.server.close();
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('\nworker output (tail):\n' + out.split('\n').slice(-15).join('\n'));
process.exit(failed.length ? 1 : 0);
