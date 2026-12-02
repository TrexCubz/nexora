// The OpenTelemetry SDK is started by `--require @nexora/telemetry/preload.cjs` (see package.json scripts),
// before Next.js loads. This file only reports server render / route errors with scrubbed messages.
export async function register() {
  /* nothing: SDK already running via preload */
}

export async function onRequestError(
  err: unknown,
  request: { path: string; method: string },
  context: { routerKind: string; routePath: string; routeType: string },
) {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { logEvent, scrubText, currentTraceId } = await import('@nexora/telemetry');
  const e = err as Error & { digest?: string };
  logEvent('error', 'web.request_error', {
    'http.route': context.routePath,
    'http.request.method': request.method, // never request.headers: they carry cookies
    'nexora.next.route_type': context.routeType,
    'nexora.next.router': context.routerKind,
    'error.type': e?.name ?? 'Error',
    'nexora.next.digest': e?.digest,
    trace_id: currentTraceId(),
  }, scrubText(e?.message ?? String(err)));
}
