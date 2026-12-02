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

module.exports = { installInstrumentationConfig, scrubUrl, scrubQuery };
