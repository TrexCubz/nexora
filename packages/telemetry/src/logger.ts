import pino from 'pino';
import { scrubText } from './privacy';

// pino is auto-instrumented by the Dash0 distribution: records go to Dash0 as OTel logs with trace_id/span_id.
// `redact` is a second line of defence for object fields; scrubText covers free-text messages.
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NEXORA_ENV === 'production' ? 'info' : 'debug'),
  redact: {
    paths: [
      'password', '*.password', 'token', '*.token', 'accessToken', '*.accessToken', 'refreshToken', '*.refreshToken',
      'apiKey', '*.apiKey', 'secret', '*.secret', 'authorization', '*.authorization', 'cookie', '*.cookie',
      'headers', '*.headers', 'email', '*.email', 'balance', '*.balance', 'prompt', '*.prompt', 'completion', '*.completion',
      'req.headers', 'res.headers',
    ],
    censor: '[REDACTED]',
  },
  hooks: {
    logMethod(args, method) {
      // Scrub every string argument (message and printf args).
      method.apply(this, args.map((a) => (typeof a === 'string' ? scrubText(a) : a)) as Parameters<typeof method>);
    },
  },
});

/** Structured audit/security events: `event.name` makes them filterable in Dash0's log explorer. */
export function logEvent(level: 'info' | 'warn' | 'error', eventName: string, fields: Record<string, unknown>, msg: string): void {
  try { logger[level]({ 'event.name': eventName, ...fields }, msg); } catch { /* never interrupt the app */ }
}
