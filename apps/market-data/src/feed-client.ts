// One exchange WebSocket connection with reconnect (exponential backoff + jitter) and a silence watchdog.
// All connection state flows into FeedHealth, which owns the LIVE / STALE / DISCONNECTED / NO_DATA decision.
import { FeedHealth, logger, type Tick } from '@nexora/telemetry';
import type { FeedSpec } from './feeds';

/** The subset of the WHATWG WebSocket API we use (Node 22+ global WebSocket, or a test double). */
export interface SocketLike {
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}
export type SocketFactory = (url: string) => SocketLike;

export interface FeedClientOptions {
  /** Max age of the last valid tick for LIVE. */
  liveMaxAgeMs: number;
  /** Reconnect when the socket is open but silent this long (half-open connections never fire close). */
  silenceReconnectMs: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  createSocket?: SocketFactory;
  onTick?: (spec: FeedSpec, tick: Tick) => void;
}

const defaultSocket: SocketFactory = (url) => new WebSocket(url) as unknown as SocketLike;

export class FeedClient {
  readonly health: FeedHealth;
  private socket: SocketLike | null = null;
  private stopped = true;
  private attempts = 0;
  private lastMessageMs = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private watchdog: NodeJS.Timeout | null = null;
  private latestTick: Tick | null = null;
  private readonly log: ReturnType<typeof logger.child>;

  constructor(readonly spec: FeedSpec, private readonly opts: FeedClientOptions) {
    this.health = new FeedHealth(spec.provider, spec.symbol, 'websocket', opts.liveMaxAgeMs);
    this.log = logger.child({ 'nexora.market.provider': spec.provider, 'nexora.market.symbol': spec.symbol });
  }

  /** Last tick that passed validation, regardless of age. Callers must check health.status() before showing it. */
  latest(): Tick | null { return this.latestTick; }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
    const every = Math.max(250, Math.floor(this.opts.silenceReconnectMs / 2));
    this.watchdog = setInterval(() => this.checkSilence(), every);
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.reconnectTimer = this.watchdog = null;
    const s = this.socket;
    this.socket = null;
    if (s) { try { s.close(1000, 'shutdown'); } catch { /* already closed */ } }
    this.health.onDisconnected();
  }

  private connect(): void {
    if (this.stopped) return;
    let socket: SocketLike;
    try {
      socket = (this.opts.createSocket ?? defaultSocket)(this.spec.url);
    } catch (err) {
      this.log.warn({ 'error.type': (err as Error)?.name ?? 'Error' }, 'feed socket creation failed');
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      if (socket !== this.socket) return;
      this.attempts = 0;
      this.lastMessageMs = Date.now();
      this.health.onConnected();
      if (this.spec.subscribeMessage) socket.send(this.spec.subscribeMessage);
      this.log.info('feed connected');
    };

    socket.onmessage = (ev) => {
      if (socket !== this.socket) return;
      this.lastMessageMs = Date.now();
      const raw = typeof ev.data === 'string' ? ev.data : Buffer.isBuffer(ev.data) ? ev.data.toString('utf8') : String(ev.data);
      const parsed = this.spec.parse(raw);
      if (parsed === 'ignore') {
        if (raw.includes('"type":"error"')) this.log.warn('feed returned an error message');
        return;
      }
      if (parsed === null) { this.health.recordInvalid('schema'); return; }
      if (this.health.onTick(parsed)) {
        this.latestTick = parsed;
        this.opts.onTick?.(this.spec, parsed);
      }
    };

    socket.onerror = () => {
      if (socket !== this.socket) return;
      this.log.warn('feed socket error'); // a close event follows
    };

    socket.onclose = (ev) => {
      if (socket !== this.socket) return;
      this.socket = null;
      this.health.onDisconnected();
      if (!this.stopped) {
        this.log.warn({ 'nexora.ws.close_code': ev?.code ?? 0 }, 'feed disconnected');
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const base = this.opts.initialBackoffMs ?? 1_000;
    const max = this.opts.maxBackoffMs ?? 30_000;
    const delay = Math.min(max, base * 2 ** this.attempts) * (0.5 + Math.random() / 2);
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect(); }, delay);
  }

  private checkSilence(): void {
    if (!this.socket || !this.health.connected) return;
    if (Date.now() - this.lastMessageMs <= this.opts.silenceReconnectMs) return;
    this.log.warn('feed silent; reconnecting');
    const s = this.socket;
    // Treat as closed now; a half-open socket may never deliver its close event.
    this.socket = null;
    this.health.onDisconnected();
    try { s.close(4000, 'silent'); } catch { /* ignore */ }
    this.scheduleReconnect();
  }
}
