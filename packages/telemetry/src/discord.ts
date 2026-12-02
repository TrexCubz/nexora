import { SpanKind } from '@opentelemetry/api';
import { ATTR } from './conventions';
import { lazy, meter, safely } from './meter';
import { tagErrorType } from './privacy';
import { withSpan } from './tracing';

const commands = lazy(() => meter().createCounter('nexora.discord.commands', { description: 'Slash command executions' }));
const commandDuration = lazy(() => meter().createHistogram('nexora.discord.command.duration', { unit: 's' }));
const gatewayEvents = lazy(() => meter().createCounter('nexora.discord.gateway.events', { description: 'ready / disconnect / reconnecting / resume / error' }));

let connected = 0;
let pingMs = -1;
let gauges = false;

export function setGatewayState(state: 'ready' | 'disconnect' | 'reconnecting' | 'resume' | 'error', ping?: number): void {
  connected = state === 'ready' || state === 'resume' ? 1 : state === 'error' ? connected : 0;
  if (ping !== undefined && ping >= 0) pingMs = ping;
  safely(() => {
    gatewayEvents().add(1, { [ATTR.outcome]: state });
    if (gauges) return;
    gauges = true;
    meter().createObservableGauge('nexora.discord.gateway.connected').addCallback((r) => r.observe(connected));
    meter().createObservableGauge('nexora.discord.gateway.ping', { unit: 'ms' }).addCallback((r) => { if (pingMs >= 0) r.observe(pingMs); });
  });
}

export function classifyDiscordError(err: unknown): string {
  const e = err as { code?: number | string; name?: string; status?: number };
  if (e?.code === 50013 || e?.code === 50001) return 'permission_denied'; // Missing Permissions / Missing Access
  if (e?.code === 'TokenInvalid' || e?.status === 401) return 'auth_failed';
  if (e?.status === 429) return 'rate_limited';
  if (e?.name === 'BackendUnavailableError') return 'backend_unavailable';
  return 'error';
}

/** Wrap a slash-command handler. Only the command NAME is recorded, never options, user or guild names. */
export function withDiscordCommand<T>(command: string, fn: () => Promise<T>): Promise<T> {
  return withSpan(`discord.command ${command}`, { [ATTR.discordCommand]: command }, async () => {
    const start = performance.now();
    let outcome = 'success';
    try {
      return await fn();
    } catch (err) {
      outcome = classifyDiscordError(err);
      throw tagErrorType(err, outcome);
    } finally {
      const attrs = { [ATTR.discordCommand]: command, [ATTR.outcome]: outcome };
      safely(() => { commands().add(1, attrs); commandDuration().record((performance.now() - start) / 1000, attrs); });
    }
  }, SpanKind.SERVER);
}
