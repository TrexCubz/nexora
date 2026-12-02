import { createHmac, randomBytes } from 'node:crypto';
import type { Attributes, AttributeValue, Span } from '@opentelemetry/api';
import { SpanStatusCode } from '@opentelemetry/api';
import { ATTR } from './conventions';
import { lazy, meter, safely } from './meter';

// ---------- pseudonyms ----------
// HMAC (not a plain hash) so ids cannot be recovered by hashing a list of known user ids.
// NEXORA_TELEMETRY_PSEUDONYM_KEY is a server-side secret; rotate it per environment.
const devKey = randomBytes(32);
let warned = false;
function pseudonymKey(): Buffer | null {
  const k = process.env.NEXORA_TELEMETRY_PSEUDONYM_KEY;
  if (k) return Buffer.from(k);
  if (process.env.NEXORA_ENV === 'production' || process.env.NEXORA_ENV === 'staging') {
    if (!warned) { warned = true; console.warn('[nexora-telemetry] NEXORA_TELEMETRY_PSEUDONYM_KEY missing; ids are not correlatable'); }
    return null;
  }
  return devKey; // dev: correlatable within one process only
}

export type PseudonymKind = 'usr' | 'acct' | 'ip' | 'discord_user' | 'discord_guild';
export function pseudonymize(kind: PseudonymKind, rawId: string | number | null | undefined): string {
  if (rawId === null || rawId === undefined || rawId === '') return `${kind}_none`;
  const key = pseudonymKey();
  if (!key) return `${kind}_unkeyed`;
  return `${kind}_${createHmac('sha256', key).update(`${kind}:${rawId}`).digest('hex').slice(0, 20)}`;
}

// ---------- redaction ----------
// Attribute keys whose *segments* indicate secrets, PII or customer financial data. Dropped entirely.
const BLOCKED_KEY_SEGMENT = /^(pass(word|wd)?|secret|token|access_?token|refresh_?token|api_?key|apikey|authorization|auth|cookie|set_?cookie|credentials?|service_?role|private_?key|mnemonic|seed|wallet|iban|card|email|phone|balance|amount|equity|prompt|completion|messages|system_instructions)$/i;

// Value patterns that are secrets wherever they appear. Order matters: most specific first.
const SECRET_PATTERNS: Array<[rule: string, re: RegExp]> = [
  ['jwt', /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g], // Supabase anon/service-role keys, access tokens
  ['supabase_key', /sb_(secret|publishable)_[A-Za-z0-9_-]{10,}/g],
  ['dash0_token', /\bauth_[A-Za-z0-9]{16,}\b/g],
  ['discord_token', /[MNO][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/g],
  ['bearer', /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi],
  ['basic_auth_url', /\/\/[^/\s:@]+:[^/\s@]+@/g], // postgres://user:pass@host
  ['private_key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
];

const redactions = lazy(() => meter().createCounter('nexora.telemetry.redactions', {
  description: 'Sensitive values blocked before export. Any increase means code tried to send a secret or PII.',
}));

function countRedaction(rule: string): void {
  safely(() => redactions().add(1, { [ATTR.redactionRule]: rule }));
}

function isBlockedKey(key: string): boolean {
  return key.split(/[.\-]/).some((seg) => BLOCKED_KEY_SEGMENT.test(seg));
}

/** Replace secrets/PII inside free text (error messages, log messages). */
export function scrubText(text: string): string {
  let out = text;
  for (const [rule, re] of SECRET_PATTERNS) {
    out = out.replace(re, () => { countRedaction(rule); return '[REDACTED]'; });
  }
  return out;
}

function scrubValue(v: AttributeValue): AttributeValue {
  if (typeof v === 'string') return scrubText(v);
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? scrubText(x) : x)) as AttributeValue;
  return v;
}

/** Use on every attribute set NEXORA code attaches to spans, logs or metrics. */
export function safeAttributes(attrs: Record<string, AttributeValue | undefined | null>): Attributes {
  const out: Attributes = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (k !== ATTR.userPseudonym && k !== ATTR.accountPseudonym && isBlockedKey(k)) {
      countRedaction(`key:${k.split('.').pop()}`.slice(0, 40));
      continue;
    }
    out[k] = scrubValue(v);
  }
  return out;
}

/** Record an error on a span without its raw message/stack leaking secrets. */
export function recordSafeException(span: Span, err: unknown, errorType?: string): void {
  safely(() => {
    const e = err instanceof Error ? err : new Error(String(err));
    const type = errorType ?? (e as { nexoraErrorType?: string }).nexoraErrorType ?? (e as { code?: string }).code ?? e.name ?? 'Error';
    span.recordException({ name: e.name, message: scrubText(e.message), stack: e.stack ? scrubText(e.stack) : undefined });
    span.setAttribute(ATTR.errorType, String(type));
    span.setStatus({ code: SpanStatusCode.ERROR, message: scrubText(e.message).slice(0, 200) });
  });
}

/** Attach a low-cardinality error.type to an error before it propagates through withSpan. */
export function tagErrorType<E>(err: E, type: string): E {
  if (err && typeof err === 'object') {
    try { Object.defineProperty(err, 'nexoraErrorType', { value: type, configurable: true }); } catch { /* frozen */ }
  }
  return err;
}
