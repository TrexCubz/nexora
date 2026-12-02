'use client';
// Dash0 Web SDK: page views, navigation timing, fetch/XHR timing (correlated with nexora-web server traces on the
// same origin), frontend errors and console warnings/errors, reported as service `nexora-web-browser`.
//
// The auth token here is PUBLIC by design (it ships in the page). Use a separate Dash0 token with only the
// "Ingesting" permission, limited to this environment's dataset. Never put DASH0_AUTH_TOKEN here.
// Session replay stays off: the SDK only records when a recorder is provided, and none is.
import { useEffect } from 'react';

let started = false;

const scrub = (v: string | undefined) => (v ? 'REDACTED' : v);

export function BrowserTelemetry() {
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_DASH0_WEB_ENDPOINT;
    const authToken = process.env.NEXT_PUBLIC_DASH0_WEB_AUTH_TOKEN;
    if (started || !url || !authToken) return;
    started = true;
    void import('@dash0/sdk-web').then(({ init }) => {
      init({
        serviceName: 'nexora-web-browser',
        serviceNamespace: 'nexora',
        environment: process.env.NEXT_PUBLIC_NEXORA_ENV ?? 'development',
        endpoint: { url, authToken, dataset: process.env.NEXT_PUBLIC_DASH0_DATASET || undefined },
        // Query strings and fragments can carry auth codes and tokens (Supabase ?code=, #access_token=).
        urlAttributeScrubber: (attrs) => ({ ...attrs, 'url.query': scrub(attrs['url.query']), 'url.fragment': scrub(attrs['url.fragment']) }),
      });
    }).catch(() => { /* monitoring must never break the page */ });
  }, []);
  return null;
}
