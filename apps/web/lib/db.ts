// Server-only Postgres pool for ledger/order writes (Supabase Postgres via SUPABASE_DB_URL).
// Query spans and pool metrics (db.client.connection.*) come from the pg auto-instrumentation.
import 'server-only';
import { Pool } from 'pg';

let pool: Pool | null = null;

export function getPool(): Pool | null {
  const connectionString = process.env.SUPABASE_DB_URL;
  if (!connectionString) return null;
  pool ??= new Pool({
    connectionString,
    max: Number(process.env.DB_POOL_MAX ?? 10),
    connectionTimeoutMillis: 3_000, // surfaces as error.type=pool_exhausted in withDbTransaction
    idleTimeoutMillis: 30_000,
    statement_timeout: 5_000,       // surfaces as error.type=timeout
  });
  return pool;
}

export type DbHealth = 'up' | 'down' | 'not_configured';

export async function checkDb(): Promise<DbHealth> {
  const p = getPool();
  if (!p) return 'not_configured';
  try {
    await p.query('SELECT 1');
    return 'up';
  } catch {
    return 'down';
  }
}
