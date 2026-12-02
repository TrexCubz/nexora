// Feed state for the terminal header (and synthetic checks): 200 only when a feed is LIVE.
// The worker URL stays server-side; the browser only ever calls this route.
import { getMarketDataHealth } from '@/lib/market-data';

export const dynamic = 'force-dynamic';

export async function GET() {
  const health = await getMarketDataHealth();
  return Response.json(health, { status: health.status === 'LIVE' ? 200 : 503, headers: { 'cache-control': 'no-store' } });
}
