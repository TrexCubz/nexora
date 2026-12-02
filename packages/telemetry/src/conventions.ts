// Single source of truth for NEXORA telemetry names. Standard OpenTelemetry keys are used where one exists
// (http.*, db.*, gen_ai.*, error.type, enduser.pseudo.id); nexora.* only for domain concepts.
//
// CARDINALITY RULE: metric attributes may only take values from the enums below.
// IDs (pseudonyms, order ids, ledger entry ids, trace ids) go on spans and logs, never on metrics.

export const SERVICES = {
  web: 'nexora-web',
  api: 'nexora-api', // only if the API is split out of Next.js later
  tradingEngine: 'nexora-trading-engine',
  marketData: 'nexora-market-data',
  ai: 'nexora-ai',
  discord: 'nexora-discord',
} as const;

export const ATTR = {
  // standard
  errorType: 'error.type',
  userPseudonym: 'enduser.pseudo.id', // spans/logs only
  // platform
  tradingMode: 'nexora.trading.mode', // always 'paper' until real trading exists
  outcome: 'nexora.outcome',
  accountPseudonym: 'nexora.account.pseudonym', // spans/logs only
  // market data
  marketProvider: 'nexora.market.provider',
  marketSymbol: 'nexora.market.symbol',
  feedKind: 'nexora.market.feed.kind',
  feedStatus: 'nexora.market.feed.status',
  invalidReason: 'nexora.market.invalid_reason',
  candleInterval: 'nexora.market.candle.interval',
  // trading / ledger
  orderStage: 'nexora.order.stage',
  orderSide: 'nexora.order.side',
  orderType: 'nexora.order.type',
  rejectReason: 'nexora.order.reject_reason',
  orderId: 'nexora.order.id', // spans/logs only
  duplicateKind: 'nexora.duplicate.kind',
  ledgerCheck: 'nexora.ledger.check',
  dbTransaction: 'nexora.db.transaction',
  // ai
  aiWorkflow: 'nexora.ai.workflow',
  aiFallbackFrom: 'nexora.ai.fallback.from',
  aiFallbackTo: 'nexora.ai.fallback.to',
  aiRefusalReason: 'nexora.ai.refusal_reason',
  // discord
  discordCommand: 'nexora.discord.command',
  // security
  securityEvent: 'nexora.security.event',
  redactionRule: 'nexora.redaction.rule',
} as const;

export const TRADING_MODE = 'paper' as const;

export const MARKET_PROVIDERS = ['binance', 'coinbase', 'kraken'] as const;
export const FEED_KINDS = ['websocket', 'rest'] as const;
// LIVE is only ever reported when the socket is connected AND the last valid update is fresh.
export const FEED_STATUSES = ['LIVE', 'STALE', 'DISCONNECTED', 'NO_DATA'] as const;
export const INVALID_REASONS = ['non_finite', 'non_positive', 'crossed_book', 'future_timestamp', 'out_of_order', 'schema'] as const;
export const CANDLE_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'] as const;

export const ORDER_STAGES = ['received', 'validated', 'rejected', 'executed', 'cancelled', 'failed'] as const;
export const ORDER_SIDES = ['buy', 'sell'] as const;
export const ORDER_TYPES = ['market', 'limit', 'stop', 'stop_limit'] as const;
export const REJECT_REASONS = ['insufficient_balance', 'invalid_quantity', 'invalid_price', 'market_data_stale', 'duplicate', 'risk_limit', 'other'] as const;
export const DUPLICATE_KINDS = ['order', 'ledger_entry'] as const;
export const LEDGER_CHECKS = ['balance_vs_ledger', 'ledger_vs_trades', 'positions_vs_trades'] as const;

export const AI_WORKFLOWS = ['bitcoin_research', 'technical_analysis', 'market_intelligence', 'risk_analysis', 'strategy_evaluation', 'portfolio_explanation'] as const;
export const AI_REFUSAL_REASONS = ['market_data_stale', 'market_data_missing', 'feed_not_live'] as const;

export const SECURITY_EVENTS = [
  'auth.login_failed', 'auth.login_succeeded', 'auth.session_invalid', 'auth.provider_error',
  'authz.denied', 'rate_limit.exceeded', 'admin.action', 'admin.access_denied', 'request.suspicious',
] as const;

export const DB_TRANSACTIONS = ['order.execute', 'order.cancel', 'ledger.post', 'account.open', 'reconciliation.read'] as const;
export const DB_ERROR_TYPES = ['duplicate', 'conflict', 'timeout', 'pool_exhausted', 'connection', 'constraint', 'error'] as const;

export type MarketProvider = (typeof MARKET_PROVIDERS)[number];
export type FeedKind = (typeof FEED_KINDS)[number];
export type FeedStatus = (typeof FEED_STATUSES)[number];
export type InvalidReason = (typeof INVALID_REASONS)[number];
export type CandleInterval = (typeof CANDLE_INTERVALS)[number];
export type OrderStage = (typeof ORDER_STAGES)[number];
export type OrderSide = (typeof ORDER_SIDES)[number];
export type OrderType = (typeof ORDER_TYPES)[number];
export type RejectReason = (typeof REJECT_REASONS)[number];
export type DuplicateKind = (typeof DUPLICATE_KINDS)[number];
export type LedgerCheck = (typeof LEDGER_CHECKS)[number];
export type AiWorkflow = (typeof AI_WORKFLOWS)[number];
export type AiRefusalReason = (typeof AI_REFUSAL_REASONS)[number];
export type SecurityEvent = (typeof SECURITY_EVENTS)[number];
export type DbTransaction = (typeof DB_TRANSACTIONS)[number];
export type DbErrorType = (typeof DB_ERROR_TYPES)[number];
