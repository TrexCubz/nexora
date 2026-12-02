// AI telemetry on OpenTelemetry GenAI semantic conventions. Prompts and completions are NEVER recorded.
import { SpanKind, context, createContextKey } from '@opentelemetry/api';
import { ATTR, type AiRefusalReason, type AiWorkflow } from './conventions';
import type { FeedSnapshot } from './market-data';
import { lazy, meter, safely } from './meter';
import { tagErrorType } from './privacy';
import { withSpan } from './tracing';

export interface GenAiCall { workflow: AiWorkflow; provider: string; model: string; operation?: 'chat' | 'text_completion' | 'embeddings' }
export interface GenAiResult<T> { value: T; inputTokens?: number; outputTokens?: number; responseModel?: string }

const opDuration = lazy(() => meter().createHistogram('gen_ai.client.operation.duration', { unit: 's' }));
const tokenUsage = lazy(() => meter().createHistogram('gen_ai.client.token.usage', { unit: '{token}' }));
const fallbacks = lazy(() => meter().createCounter('nexora.ai.fallbacks', { description: 'Provider/model fallback events' }));
const refusals = lazy(() => meter().createCounter('nexora.ai.stale_input_refusals', { description: 'AI runs refused because market data was not LIVE/fresh' }));

export function classifyAiError(err: unknown): string {
  const e = err as { name?: string; code?: string; status?: number; message?: string; cause?: { code?: string } };
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return 'timeout';
  const code = e?.code ?? e?.cause?.code;
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ECONNRESET') return 'provider_unavailable';
  if (e?.status === 404 || /model .*not found/i.test(e?.message ?? '')) return 'model_not_found';
  if (e?.status === 429) return 'rate_limited';
  if (typeof e?.status === 'number' && e.status >= 500) return 'provider_error';
  return e?.name ?? 'error';
}

/** Wrap one model call. fn returns token counts when the provider reports them (Ollama: prompt_eval_count / eval_count). */
export function withGenAiCall<T>(call: GenAiCall, fn: () => Promise<GenAiResult<T>>): Promise<T> {
  const op = call.operation ?? 'chat';
  const base = {
    'gen_ai.operation.name': op, 'gen_ai.provider.name': call.provider,
    'gen_ai.request.model': call.model, [ATTR.aiWorkflow]: call.workflow,
  };
  return withSpan(`${op} ${call.model}`, base, async (span) => {
    const start = performance.now();
    let errorType: string | undefined;
    try {
      const r = await fn();
      safely(() => {
        if (r.responseModel) span.setAttribute('gen_ai.response.model', r.responseModel);
        if (r.inputTokens !== undefined) { span.setAttribute('gen_ai.usage.input_tokens', r.inputTokens); tokenUsage().record(r.inputTokens, { ...base, 'gen_ai.token.type': 'input' }); }
        if (r.outputTokens !== undefined) { span.setAttribute('gen_ai.usage.output_tokens', r.outputTokens); tokenUsage().record(r.outputTokens, { ...base, 'gen_ai.token.type': 'output' }); }
      });
      return r.value;
    } catch (err) {
      errorType = classifyAiError(err);
      throw tagErrorType(err, errorType);
    } finally {
      safely(() => opDuration().record((performance.now() - start) / 1000, { ...base, ...(errorType ? { [ATTR.errorType]: errorType } : {}) }));
    }
  }, SpanKind.CLIENT);
}

export function recordFallback(workflow: AiWorkflow, from: string, to: string, reason: string): void {
  safely(() => fallbacks().add(1, { [ATTR.aiWorkflow]: workflow, [ATTR.aiFallbackFrom]: from, [ATTR.aiFallbackTo]: to, [ATTR.errorType]: reason }));
}

export class MarketDataUnavailableError extends Error {
  constructor(readonly reason: AiRefusalReason) { super(`Market data unavailable for AI analysis: ${reason}`); this.name = 'MarketDataUnavailableError'; }
}

/**
 * Call before building any market-dependent prompt. Throws instead of letting the model fill gaps.
 * The workflow must surface "data unavailable" to the user, never a generated substitute.
 */
export function requireLiveMarketData(workflow: AiWorkflow, feeds: FeedSnapshot[], maxAgeSeconds: number): void {
  let reason: AiRefusalReason | null = null;
  if (feeds.length === 0 || feeds.every((f) => f.lastValidUpdateMs === null)) reason = 'market_data_missing';
  else if (!feeds.some((f) => f.status === 'LIVE')) reason = 'feed_not_live';
  else if (Math.min(...feeds.map((f) => f.ageSeconds ?? Infinity)) > maxAgeSeconds) reason = 'market_data_stale';
  if (reason) {
    safely(() => refusals().add(1, { [ATTR.aiWorkflow]: workflow, [ATTR.aiRefusalReason]: reason! }));
    throw new MarketDataUnavailableError(reason);
  }
}

// Same Symbol.for key the OTel SDK uses for suppressTracing, so health probes do not create spans every 15 s.
const SUPPRESS_TRACING = createContextKey('OpenTelemetry SDK Context Key SUPPRESS_TRACING');

/** Probe Ollama (/api/tags) and export availability gauges. Returns a stop function. */
export function monitorOllama(baseUrl: string, requiredModels: string[], intervalMs = 15_000): () => void {
  let up = 0;
  let available = new Set<string>();
  const probe = async () => {
    await context.with(context.active().setValue(SUPPRESS_TRACING, true), async () => {
      try {
        const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/tags`, { signal: AbortSignal.timeout(3_000) });
        const body = (await res.json()) as { models?: Array<{ name: string }> };
        up = res.ok ? 1 : 0;
        available = new Set((body.models ?? []).map((m) => m.name));
      } catch { up = 0; available = new Set(); }
    });
  };
  safely(() => {
    meter().createObservableGauge('nexora.ai.provider.up', { description: '1 if the AI provider answered its health probe' })
      .addCallback((r) => r.observe(up, { 'gen_ai.provider.name': 'ollama' }));
    meter().createObservableGauge('nexora.ai.model.available', { description: '1 if a required model is loaded/pullable on the provider' })
      .addCallback((r) => requiredModels.forEach((m) => r.observe(up && available.has(m) ? 1 : 0, { 'gen_ai.provider.name': 'ollama', 'gen_ai.request.model': m })));
  });
  void probe();
  const t = setInterval(() => void probe(), intervalMs);
  t.unref?.();
  return () => clearInterval(t);
}
