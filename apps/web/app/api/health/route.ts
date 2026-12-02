// Liveness: the Next.js server is up. Used by Dash0 synthetic checks for "application unavailable".
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ status: 'ok', service: 'nexora-web' }, { headers: { 'cache-control': 'no-store' } });
}
