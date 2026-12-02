import { metrics, trace } from '@opentelemetry/api';

// The Dash0 distribution registers the global providers; before that (or with telemetry disabled) these are no-ops.
export const meter = () => metrics.getMeter('nexora');
export const tracer = () => trace.getTracer('nexora');

// Never let telemetry code break a request.
export function safely(fn: () => void): void {
  try { fn(); } catch { /* telemetry must not interrupt the application */ }
}

/** Create an instrument once, on first use (after the distribution has registered the SDK via --require). */
export function lazy<T>(create: () => T): () => T {
  let v: T | undefined;
  return () => (v ??= create());
}
