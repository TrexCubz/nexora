// Readiness: 503 only when a configured dependency the web app needs to serve is down (the database).
// Market data is reported but does not fail readiness: the app still serves, and the header shows the feed state.
import { currentTraceId } from '@nexora/telemetry';
import { checkDb } from '@/lib/db';
import { getMarketDataHealth } from '@/lib/market-data';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [db, market] = await Promise.all([checkDb(), getMarketDataHealth()]);
  const ok = db !== 'down';
  return Response.json(
    {
      status: ok ? 'ok' : 'degraded',
      db,
      marketData: market.error ?? market.status,
      ...(ok ? {} : { traceId: currentTraceId() }),
    },
    { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
