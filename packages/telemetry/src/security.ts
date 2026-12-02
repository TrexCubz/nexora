import { context, trace } from '@opentelemetry/api';
import { ATTR, type SecurityEvent } from './conventions';
import { logEvent } from './logger';
import { lazy, meter, safely } from './meter';
import { pseudonymize, safeAttributes } from './privacy';
import { currentTraceId } from './tracing';

const events = lazy(() => meter().createCounter('nexora.security.events', { description: 'Security-relevant events' }));

export interface SecurityEventDetails {
  userId?: string;        // raw id -> pseudonymized here
  clientIp?: string;      // raw ip -> pseudonymized here (IPs are personal data)
  route?: string;         // route TEMPLATE, e.g. /api/orders/[id], never the raw URL
  reason?: string;        // short machine code, e.g. invalid_credentials, missing_role:admin
  action?: string;        // for admin.action: e.g. user.role_changed, engine.paused
}

/** Count (metric, low-cardinality) + log (detail, pseudonymous) + span event (trace correlation). */
export function securityEvent(event: SecurityEvent, d: SecurityEventDetails = {}): void {
  safely(() => {
    events().add(1, { [ATTR.securityEvent]: event });
    const detail = safeAttributes({
      [ATTR.userPseudonym]: d.userId ? pseudonymize('usr', d.userId) : undefined,
      'nexora.client.pseudonym': d.clientIp ? pseudonymize('ip', d.clientIp) : undefined,
      'http.route': d.route,
      'nexora.security.reason': d.reason,
      'nexora.admin.action': d.action,
    });
    trace.getSpan(context.active())?.addEvent(`security.${event}`, detail);
    const level = event === 'auth.login_succeeded' || event === 'admin.action' ? 'info' : 'warn';
    logEvent(level, `security.${event}`, { ...detail, [ATTR.securityEvent]: event, trace_id: currentTraceId() }, `Security event ${event}`);
  });
}
