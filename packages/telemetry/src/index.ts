import { logEvent } from './logger';
import { lazy, meter, safely } from './meter';
import { scrubText } from './privacy';

export * from './conventions';
export * from './privacy';
export * from './tracing';
export * from './logger';
export * from './market-data';
export * from './trading';
export * from './ai';
export * from './security';
export * from './discord';

const heartbeat = lazy(() => meter().createObservableGauge('nexora.service.heartbeat', { description: 'Always 1 while the process runs; absence = service down' }));

/** Call once per long-running process (trading engine, market data, AI worker, Discord bot). */
export function startServiceTelemetry(): void {
  safely(() => heartbeat().addCallback((r) => r.observe(1)));
  process.on('uncaughtException', (err) => {
    logEvent('error', 'process.crash', { 'error.type': err.name }, `Uncaught exception: ${scrubText(err.message)}`);
    process.exitCode = 1;
    // Let the distribution's empty-event-loop hook flush, then exit.
    setTimeout(() => process.exit(1), 1_000).unref();
  });
  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    logEvent('error', 'process.unhandled_rejection', {}, `Unhandled rejection: ${scrubText(msg)}`);
  });
}
