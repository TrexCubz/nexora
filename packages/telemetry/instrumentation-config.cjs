// Adds NEXORA privacy settings to the auto-instrumentations the Dash0 distribution creates.
// The distribution calls getNodeAutoInstrumentations(config) itself and exposes no hook for instrumentation options,
// so we wrap that export before the distribution is loaded and merge our config into whatever it passes.
//
// What it does: query-string VALUES on HTTP server/client spans (http + fetch/undici) are replaced with REDACTED,
// unless the parameter is on the allowlist (NEXORA_TELEMETRY_SAFE_QUERY_PARAMS). This keeps one-time auth codes
// (Supabase ?code=...), tokens and emails in URLs out of Dash0.
'use strict';

const REDACTED = 'REDACTED';
const DEFAULT_SAFE = ['interval', 'limit', 'symbol', 'timeframe', 'page', 'from', 'to'];
const safeParams = new Set(
  (process.env.NEXORA_TELEMETRY_SAFE_QUERY_PARAMS ? process.env.NEXORA_TELEMETRY_SAFE_QUERY_PARAMS.split(',') : DEFAULT_SAFE)
    .map((s) => s.trim().toLowerCase()).filter(Boolean),
);

function scrubQuery(query) {
  const q = query.startsWith('?') ? query.slice(1) : query;
  if (!q) return query;
  const out = q.split('&').map((pair) => {
    const eq = pair.indexOf('=');
    const key = eq === -1 ? pair : pair.slice(0, eq);
    let name = key;
    try { name = decodeURIComponent(key); } catch { /* keep raw */ }
    return safeParams.has(name.toLowerCase()) ? pair : `${key}=${REDACTED}`;
  }).join('&');
  return query.startsWith('?') ? `?${out}` : out;
}

function scrubUrl(url) {
  const i = url.indexOf('?');
  if (i === -1) return url;
  const hash = url.indexOf('#', i);
  const query = hash === -1 ? url.slice(i) : url.slice(i, hash);
  return url.slice(0, i) + scrubQuery(query); // fragment dropped
}

const URL_KEYS = ['url.full', 'http.url', 'http.target'];

/** Rewrites URL attributes already set on a span (SDK spans expose `.attributes`). */
function scrubSpanUrls(span) {
  try {
    const attrs = span && span.attributes;
    if (!attrs) return;
    for (const k of URL_KEYS) {
      if (typeof attrs[k] === 'string' && attrs[k].includes('?')) span.setAttribute(k, scrubUrl(attrs[k]));
    }
    if (typeof attrs['url.query'] === 'string' && attrs['url.query']) span.setAttribute('url.query', scrubQuery(attrs['url.query']));
  } catch { /* never break a request */ }
}

function chain(existing, extra) {
  return function chained(...args) {
    try { if (typeof existing === 'function') existing.apply(this, args); } catch { /* ignore */ }
    extra(...args);
  };
}

function nexoraConfig(base) {
  const cfg = Object.assign({}, base);
  const http = Object.assign({}, cfg['@opentelemetry/instrumentation-http']);
  http.requestHook = chain(http.requestHook, (span) => scrubSpanUrls(span));
  cfg['@opentelemetry/instrumentation-http'] = http;
  const undici = Object.assign({}, cfg['@opentelemetry/instrumentation-undici']);
  undici.requestHook = chain(undici.requestHook, (span) => scrubSpanUrls(span));
  cfg['@opentelemetry/instrumentation-undici'] = undici;
  return cfg;
}

/** Must run before require('@dash0/opentelemetry'). Returns true when the wrap is in place. */
function installInstrumentationConfig() {
  try {
    const distro = require.resolve('@dash0/opentelemetry');
    const autoPath = require.resolve('@opentelemetry/auto-instrumentations-node', { paths: [distro] });
    const auto = require(autoPath);
    const original = auto.getNodeAutoInstrumentations;
    if (typeof original !== 'function') return false;
    Object.defineProperty(auto, 'getNodeAutoInstrumentations', {
      configurable: true,
      enumerable: true,
      get: () => (config) => original(nexoraConfig(config)),
    });
    return true;
  } catch {
    return false;
  }
}

// ---------- tracer-level scrubbing ----------
// Frameworks create their own spans with URL attributes (Next.js sets http.target to the raw request URL on its
// BaseServer.handleRequest span). Wrapping the SDK tracer provider's getTracer covers every tracer obtained after
// start-up, which is how Next.js (and app code) get theirs.

function scrubAttributeValue(key, value) {
  if (typeof value !== 'string') return value;
  if (key === 'url.query') return value ? scrubQuery(value) : value;
  if (URL_KEYS.includes(key) && value.includes('?')) return scrubUrl(value);
  return value;
}

function scrubAttributes(attrs) {
  if (!attrs || typeof attrs !== 'object') return attrs;
  const out = {};
  for (const k of Object.keys(attrs)) out[k] = scrubAttributeValue(k, attrs[k]);
  return out;
}

function wrapSpan(span) {
  if (!span || span.__nexoraScrubbed) return span;
  try {
    const setAttribute = span.setAttribute.bind(span);
    const setAttributes = span.setAttributes.bind(span);
    span.setAttribute = (k, v) => setAttribute(k, scrubAttributeValue(k, v));
    span.setAttributes = (a) => setAttributes(scrubAttributes(a));
    Object.defineProperty(span, '__nexoraScrubbed', { value: true });
  } catch { /* leave span as is */ }
  return span;
}

function wrapTracer(api, tracer) {
  const startSpan = (name, options, ctx) => {
    const opts = options && options.attributes ? Object.assign({}, options, { attributes: scrubAttributes(options.attributes) }) : options;
    return wrapSpan(tracer.startSpan(name, opts, ctx));
  };
  return {
    startSpan,
    startActiveSpan(name, ...args) {
      const fn = args.pop();
      const [options, ctx] = args;
      const parent = ctx ?? api.context.active();
      const span = startSpan(name, options, parent);
      return api.context.with(api.trace.setSpan(parent, span), fn, undefined, span);
    },
  };
}

/** Must run after require('@dash0/opentelemetry'). Returns true when the SDK provider is wrapped. */
function installTracerScrubbing() {
  try {
    const distro = require.resolve('@dash0/opentelemetry');
    const api = require(require.resolve('@opentelemetry/api', { paths: [distro] }));
    const proxy = api.trace.getTracerProvider();
    const delegate = typeof proxy.getDelegate === 'function' ? proxy.getDelegate() : null;
    if (!delegate || delegate === proxy || typeof delegate.getTracer !== 'function') return false;
    if (delegate.__nexoraScrubbed) return true;
    const getTracer = delegate.getTracer.bind(delegate);
    const cache = new Map();
    delegate.getTracer = (name, version, options) => {
      const key = `${name}@${version ?? ''}`;
      if (!cache.has(key)) cache.set(key, wrapTracer(api, getTracer(name, version, options)));
      return cache.get(key);
    };
    Object.defineProperty(delegate, '__nexoraScrubbed', { value: true });
    return true;
  } catch {
    return false;
  }
}

/** Fail closed for traces when scrubbing cannot be installed. */
function disableTracing() {
  try {
    const distro = require.resolve('@dash0/opentelemetry');
    require(require.resolve('@opentelemetry/api', { paths: [distro] })).trace.disable();
  } catch { /* nothing registered */ }
}

module.exports = { installInstrumentationConfig, installTracerScrubbing, disableTracing, scrubUrl, scrubQuery };
