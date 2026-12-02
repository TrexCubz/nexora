// Paper-trading engine + ledger telemetry. Every metric carries nexora.trading.mode="paper".
// NOTHING here writes to balances, ledger entries or positions: detection only, humans decide.
import {
  ATTR, TRADING_MODE, type DbErrorType, type DbTransaction, type DuplicateKind, type LedgerCheck,
  type OrderSide, type OrderStage, type OrderType, type RejectReason,
} from './conventions';
import { logEvent } from './logger';
import { lazy, meter, safely } from './meter';
import { pseudonymize, tagErrorType } from './privacy';
import { currentTraceId, withSpan } from './tracing';

const mode = { [ATTR.tradingMode]: TRADING_MODE };

const orders = lazy(() => meter().createCounter('nexora.trading.orders', { description: 'Simulated orders by lifecycle stage' }));
const execDuration = lazy(() => meter().createHistogram('nexora.trading.execution.duration', { unit: 's', description: 'Simulated order validation-to-fill latency' }));
const duplicates = lazy(() => meter().createCounter('nexora.trading.duplicate_attempts', { description: 'Rejected duplicate orders / ledger entries (idempotency key hit)' }));
const positionFailures = lazy(() => meter().createCounter('nexora.trading.position_calculation.failures'));
const dbTx = lazy(() => meter().createCounter('nexora.db.transactions', { description: 'Application DB transactions by outcome' }));
const dbTxDuration = lazy(() => meter().createHistogram('nexora.db.transaction.duration', { unit: 's' }));
const reconRuns = lazy(() => meter().createCounter('nexora.ledger.reconciliation.runs'));

export function recordOrder(stage: OrderStage, o: { side: OrderSide; type: OrderType; rejectReason?: RejectReason }): void {
  safely(() => orders().add(1, {
    ...mode, [ATTR.orderStage]: stage, [ATTR.orderSide]: o.side, [ATTR.orderType]: o.type,
    ...(stage === 'rejected' ? { [ATTR.rejectReason]: o.rejectReason ?? 'other' } : {}),
  }));
}

export function recordExecution(durationMs: number, o: { side: OrderSide; type: OrderType; outcome: 'executed' | 'failed' }): void {
  safely(() => execDuration().record(durationMs / 1000, { ...mode, [ATTR.orderSide]: o.side, [ATTR.orderType]: o.type, [ATTR.outcome]: o.outcome }));
}

export function recordDuplicate(kind: DuplicateKind): void {
  safely(() => duplicates().add(1, { ...mode, [ATTR.duplicateKind]: kind }));
}

export function recordPositionCalculationFailure(): void {
  safely(() => positionFailures().add(1, mode));
}

// ---------- database transactions (pg Pool against Supabase Postgres) ----------
export interface ClientLike { query(sql: string, params?: unknown[]): Promise<unknown>; release(err?: Error | boolean): void }
export interface PoolLike { connect(): Promise<ClientLike> }

export function classifyPgError(err: unknown): DbErrorType {
  const code = (err as { code?: string })?.code ?? '';
  const msg = (err as { message?: string })?.message ?? '';
  if (code === '23505') return 'duplicate';
  if (code === '40001' || code === '40P01') return 'conflict';
  if (code === '57014') return 'timeout'; // statement_timeout
  if (code === '53300' || /timeout exceeded when trying to connect/i.test(msg)) return 'pool_exhausted';
  if (code.startsWith('08') || ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND'].includes(code)) return 'connection';
  if (code.startsWith('23')) return 'constraint';
  return 'error';
}

/** BEGIN/COMMIT/ROLLBACK with a span, outcome metric and classified error.type. Query spans come from the pg instrumentation. */
export function withDbTransaction<T>(pool: PoolLike, name: DbTransaction, fn: (c: ClientLike) => Promise<T>): Promise<T> {
  return withSpan(`db.transaction ${name}`, { [ATTR.dbTransaction]: name, 'db.system.name': 'postgresql', ...mode }, async () => {
    const start = performance.now();
    let outcome: 'committed' | 'rolled_back' = 'committed';
    let errorType: DbErrorType | undefined;
    let client: ClientLike | undefined;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      outcome = 'rolled_back';
      errorType = classifyPgError(err);
      if (client) await client.query('ROLLBACK').catch(() => undefined);
      if (errorType === 'duplicate') recordDuplicate(name.startsWith('ledger') ? 'ledger_entry' : 'order');
      throw tagErrorType(err, errorType);
    } finally {
      client?.release();
      const attrs = { [ATTR.dbTransaction]: name, [ATTR.outcome]: outcome, ...(errorType ? { [ATTR.errorType]: errorType } : {}) };
      safely(() => { dbTx().add(1, attrs); dbTxDuration().record((performance.now() - start) / 1000, attrs); });
    }
  });
}

// ---------- ledger integrity ----------
export interface ReconciliationFinding {
  accountId: string;            // raw internal id: pseudonymized before it is logged
  ledgerEntryIds: string[];     // internal row ids (no amounts) so reviewers can find the rows
  tradeIds?: string[];
  positionIds?: string[];
}
export interface ReconciliationResult { accountsChecked: number; findings: ReconciliationFinding[]; error?: unknown }

const lastDiscrepancies = new Map<LedgerCheck, number>();
const lastCompletedMs = new Map<LedgerCheck, number>();
let reconGauges = false;
function registerReconGauges(): void {
  if (reconGauges) return;
  reconGauges = true;
  safely(() => {
    meter().createObservableGauge('nexora.ledger.discrepancies', { description: 'Accounts with a discrepancy in the last completed check' })
      .addCallback((r) => lastDiscrepancies.forEach((n, check) => r.observe(n, { ...mode, [ATTR.ledgerCheck]: check })));
    meter().createObservableGauge('nexora.ledger.reconciliation.age', { unit: 's', description: 'Seconds since the check last completed' })
      .addCallback((r) => lastCompletedMs.forEach((t, check) => r.observe((Date.now() - t) / 1000, { ...mode, [ATTR.ledgerCheck]: check })));
  });
}

/**
 * Call at the end of each read-only reconciliation run. Emits metrics + one audit log per finding.
 * The caller must ALSO insert each finding into an append-only audit table (e.g. ledger_reconciliation_findings)
 * with the amounts involved; amounts never go to Dash0.
 */
export function reportReconciliation(check: LedgerCheck, res: ReconciliationResult): void {
  registerReconGauges();
  const outcome = res.error ? 'error' : res.findings.length ? 'discrepancy' : 'clean';
  safely(() => reconRuns().add(1, { ...mode, [ATTR.ledgerCheck]: check, [ATTR.outcome]: outcome }));
  if (res.error) {
    logEvent('error', 'ledger.reconciliation_failed', { [ATTR.ledgerCheck]: check, trace_id: currentTraceId() }, 'Ledger reconciliation run failed');
    return;
  }
  lastDiscrepancies.set(check, res.findings.length);
  lastCompletedMs.set(check, Date.now());
  for (const f of res.findings) {
    logEvent('error', 'ledger.discrepancy', {
      [ATTR.ledgerCheck]: check, ...mode,
      [ATTR.accountPseudonym]: pseudonymize('acct', f.accountId),
      'nexora.ledger.entry_ids': f.ledgerEntryIds.slice(0, 50),
      'nexora.trade_ids': (f.tradeIds ?? []).slice(0, 50),
      'nexora.position_ids': (f.positionIds ?? []).slice(0, 50),
      'nexora.action_taken': 'none_human_review_required',
      trace_id: currentTraceId(),
    }, 'Ledger discrepancy detected; balances NOT modified; human review required');
  }
}
