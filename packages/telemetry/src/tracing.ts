import { SpanKind, context, trace, type AttributeValue, type Span } from '@opentelemetry/api';
import { recordSafeException, safeAttributes } from './privacy';
import { tracer } from './meter';

type Attrs = Record<string, AttributeValue | undefined | null>;

/** Run fn inside an active span. Errors are recorded (scrubbed) and re-thrown unchanged. */
export function withSpan<T>(name: string, attrs: Attrs, fn: (span: Span) => Promise<T> | T, kind: SpanKind = SpanKind.INTERNAL): Promise<T> {
  return tracer().startActiveSpan(name, { kind, attributes: safeAttributes(attrs) }, async (span) => {
    try {
      return await fn(span);
    } catch (err) {
      recordSafeException(span, err);
      throw err;
    } finally {
      span.end();
    }
  });
}

/** Trace id of the current request, for error responses and support tickets ("reference: <traceId>"). */
export function currentTraceId(): string | undefined {
  const sc = trace.getSpan(context.active())?.spanContext();
  return sc && sc.traceId !== '00000000000000000000000000000000' ? sc.traceId : undefined;
}
