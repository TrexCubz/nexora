// Loaded via NODE_OPTIONS="--require @nexora/telemetry/preload.cjs" BEFORE any application module, so
// auto-instrumentation can patch http, pg, undici and pino.
// Builds Dash0 exporter settings from server-only env vars and never throws: no credentials => telemetry off, app runs.
'use strict';
const env = process.env;
const ENVIRONMENTS = ['development', 'staging', 'production'];
const nexoraEnv = ENVIRONMENTS.includes(env.NEXORA_ENV) ? env.NEXORA_ENV : 'development';
const hasCredentials = Boolean(env.OTEL_EXPORTER_OTLP_HEADERS || env.DASH0_AUTH_TOKEN);

if (!hasCredentials || !env.DASH0_OTEL_COLLECTOR_BASE_URL) {
  env.DASH0_DISABLE = 'true';
  console.warn('[nexora-telemetry] Dash0 credentials or DASH0_OTEL_COLLECTOR_BASE_URL missing; telemetry disabled');
} else {
  if (!env.OTEL_EXPORTER_OTLP_HEADERS) {
    const dataset = env.DASH0_DATASET || `nexora-${nexoraEnv}`;
    env.OTEL_EXPORTER_OTLP_HEADERS = `Authorization=Bearer ${env.DASH0_AUTH_TOKEN},Dash0-Dataset=${dataset}`;
  }
  const existing = env.OTEL_RESOURCE_ATTRIBUTES || '';
  if (!/service\.namespace=/.test(existing)) { // child processes inherit the already-built value
    const base = [
      'service.namespace=nexora',
      `deployment.environment.name=${nexoraEnv}`,
      'nexora.trading.mode=paper',
      env.NEXORA_VERSION ? `service.version=${env.NEXORA_VERSION}` : null,
    ].filter(Boolean).join(',');
    env.OTEL_RESOURCE_ATTRIBUTES = existing ? `${base},${existing}` : base;
  }
  env.OTEL_EXPORTER_OTLP_COMPRESSION = env.OTEL_EXPORTER_OTLP_COMPRESSION || 'gzip';
  env.DASH0_AUTOMATIC_SERVICE_NAME = 'false';
  if (!env.OTEL_SERVICE_NAME || env.OTEL_SERVICE_NAME === 'nexora') {
    console.warn('[nexora-telemetry] set OTEL_SERVICE_NAME per process (nexora-web, nexora-market-data, nexora-discord)');
  }
}
// URL query scrubbing for http + fetch spans. Fail closed: if it cannot be installed, do not export at all.
if (env.DASH0_DISABLE !== 'true' && !require('./instrumentation-config.cjs').installInstrumentationConfig()) {
  env.DASH0_DISABLE = 'true';
  console.warn('[nexora-telemetry] could not install URL redaction for auto-instrumentation; telemetry disabled');
}
try {
  require('@dash0/opentelemetry');
} catch (e) {
  console.warn('[nexora-telemetry] failed to load @dash0/opentelemetry; continuing without telemetry', e && e.message);
}
// URL scrubbing for spans created by frameworks (e.g. Next.js http.target). Fail closed for traces.
if (env.DASH0_DISABLE !== 'true') {
  const cfg = require('./instrumentation-config.cjs');
  if (!cfg.installTracerScrubbing()) {
    cfg.disableTracing();
    console.warn('[nexora-telemetry] could not install span URL redaction; tracing disabled');
  }
}
