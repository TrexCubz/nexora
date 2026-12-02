// nexora-market-data: holds the exchange WebSocket connections and serves /status, /price and /healthz.
// Start with: OTEL_SERVICE_NAME=nexora-market-data node --require @nexora/telemetry/preload.cjs dist/index.js
import { logger, startServiceTelemetry } from '@nexora/telemetry';
import { loadConfig } from './config';
import { FeedClient } from './feed-client';
import { createStatusServer } from './status-server';

startServiceTelemetry();

const config = loadConfig();
const clients = config.feeds.map((spec) => new FeedClient(spec, {
  liveMaxAgeMs: config.liveMaxAgeMs,
  silenceReconnectMs: config.silenceReconnectMs,
}));
clients.forEach((c) => c.start());

const server = createStatusServer(clients);
server.listen(config.statusPort, config.statusHost, () => {
  logger.info({ 'server.address': config.statusHost, 'server.port': config.statusPort, feeds: config.feeds.map((f) => `${f.provider}:${f.symbol}`) }, 'market data status server listening');
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'market data worker shutting down');
  clients.forEach((c) => c.stop());
  server.close();
  server.closeAllConnections?.();
  // The event loop now empties; the Dash0 distribution flushes telemetry on exit.
  setTimeout(() => process.exit(0), 3_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
