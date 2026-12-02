'use client';
// Terminal header ported 1:1 from the Stitch export (code.html <header>), markup and classes unchanged.
// Only the values are bound to data. Values without a backing service yet render "—" instead of the
// mockup's hardcoded numbers, so nothing on screen is invented.
import { useEffect, useState } from 'react';
import { feedBadge, formatAge, formatUsd, type MarketDataHealth } from '@/lib/feed-label';

type Ready = { db: 'up' | 'down' | 'not_configured' } | null;

const toneText = { live: 'text-primary', warn: 'text-secondary', down: 'text-error', neutral: 'text-on-surface-variant' } as const;
const toneDot = { live: 'bg-primary', warn: 'bg-secondary', down: 'bg-error', neutral: 'bg-outline' } as const;

function usePoll<T>(url: string, everyMs: number): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        const body = (await res.json()) as T;
        if (alive) setValue(body);
      } catch {
        if (alive) setValue(null); // unknown, never "last known good"
      }
    };
    void tick();
    const t = setInterval(tick, everyMs);
    return () => { alive = false; clearInterval(t); };
  }, [url, everyMs]);
  return value;
}

const DASH = '—';

export function TerminalHeader() {
  const market = usePoll<MarketDataHealth>('/api/health/market-data', 2_000);
  const ready = usePoll<Ready>('/api/health/ready', 10_000);
  const badge = feedBadge(market);
  const price = market?.status === 'LIVE' ? market.price : null;
  const db = ready?.db;
  const dbText = db === 'up' ? 'UP' : db === 'down' ? 'DOWN' : db === 'not_configured' ? 'NOT CONFIGURED' : DASH;
  const dbTone = db === 'up' ? 'text-primary' : db === 'down' ? 'text-error' : 'text-on-surface-variant';

  return (
    <header className="fixed top-0 left-0 right-0 z-50 bg-surface-container-lowest">
      <div className="h-14 w-full px-space-lg flex items-center justify-between">
        <div className="flex items-center gap-space-md">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="Nexora Luxury Corporate Logo Display.png" className="h-8 w-auto object-contain" src="https://lh3.googleusercontent.com/aida/ALJJyrBRfjVsip15NVjLqvwoTeiJlkmcO-d-cF3_3-v8SJbJH5VsOsKwjDMw4u9f7m-b9CGDeq0JNjlYwDJSyyOdeMTxKFJhXgs022GtnZVg91m6kHP0_-seX8ULi4DMUw3SJMzxJ6de7_Ng9X1BeImHpeqD03QZQXW6wuJE2i2a4hfx7YnFY9coDKu2iQNmJQCoT437MyoC3HYby9D953U75G1I4jebNx_fcNyUifiDPhGNzkjzEwEAwC6HNdj0" />
          <div className="flex flex-col">
            <span className="font-headline-md text-headline-md tracking-wider text-secondary">NEXORA</span>
            <span className="font-label-caps text-label-caps tracking-widest text-on-surface-variant uppercase">Institutional Terminal</span>
          </div>
          <div className="h-6 w-px bg-surface-container-high mx-space-xs"></div>
          <div className="inline-flex items-center gap-space-xs px-space-sm py-space-xxs bg-surface-container-low rounded" data-testid="feed-badge" data-feed-tone={badge.tone}>
            <span className={`w-1.5 h-1.5 rounded-full ${toneDot[badge.tone]} ${badge.pulse ? 'animate-pulse' : ''}`}></span>
            <span className={`font-mono-data-sm text-mono-data-sm ${toneText[badge.tone]} uppercase`}>{badge.text}</span>
          </div>
        </div>
        <div className="hidden 2xl:flex items-center gap-space-md font-mono-data-sm text-mono-data-sm">
          <div className="flex items-center gap-space-xs px-space-sm py-space-xxs bg-surface-container-low rounded">
            <span className="text-on-surface-variant">BTC/USD</span>
            <span className={`${price ? 'text-primary' : 'text-on-surface-variant'} font-mono-data-md text-mono-data-md`} data-testid="btc-price">{formatUsd(price?.price)}</span>
            {price ? <span className="text-on-surface-variant px-space-xxs rounded">{price.provider.toUpperCase()} · {formatAge(price.ageSeconds)}</span> : null}
          </div>
          <div className="flex items-center gap-space-xs px-space-sm py-space-xxs bg-surface-container-low rounded text-on-surface-variant"><span>Vol 24h:</span><span className="text-on-surface">{DASH}</span></div>
          <div className="flex items-center gap-space-xs px-space-sm py-space-xxs bg-surface-container-low rounded text-on-surface-variant"><span>Dominance:</span><span className="text-secondary">{DASH}</span></div>
          <div className="flex items-center gap-space-xs px-space-sm py-space-xxs bg-surface-container-low rounded text-on-surface-variant"><span>Halving:</span><span className="text-on-surface">{DASH}</span></div>
          <div className="flex items-center gap-space-xs px-space-sm py-space-xxs bg-surface-container-low rounded text-on-surface-variant"><span>Gas:</span><span className="text-primary">{DASH}</span></div>
        </div>
        <div className="flex items-center gap-space-md">
          <div className="hidden xl:flex items-center gap-space-xs px-space-sm py-space-xxs bg-surface-container-low rounded">
            <span className="font-label-caps text-label-caps uppercase text-secondary">SIMULATION ENGINE</span>
            <span className="w-2 h-2 rounded-full bg-outline" title="Trading engine health not monitored yet"></span>
          </div>
          <div className="hidden md:flex flex-col text-right font-mono-data-sm text-mono-data-sm">
            <span className="text-secondary">{DASH} USDT</span>
            <span className="text-on-surface-variant text-[10px]">Avail: {DASH}</span>
          </div>
          <div className="h-6 w-px bg-surface-container-high mx-space-xxs hidden md:block"></div>
          <div className="hidden lg:flex flex-col text-right">
            <span className="font-title-sm text-title-sm text-on-surface">{DASH}</span>
            <span className="font-label-caps text-label-caps text-on-surface-variant uppercase">Not signed in</span>
          </div>
          <div className="w-8 h-8 rounded-full bg-primary flex items-center justify-center"><span className="material-symbols-outlined text-on-primary text-[18px]">person</span></div>
        </div>
      </div>
      <div className="h-10 w-full px-space-lg bg-surface-container-low flex items-center justify-between">
        <div className="flex items-center gap-space-sm">
          <span className="font-label-caps text-label-caps uppercase text-on-surface-variant">SESSION:</span>
          <span className="font-mono-data-sm text-mono-data-sm text-on-surface">{DASH}</span>
          <span className="text-on-surface-variant">•</span>
          <span className="font-label-caps text-label-caps uppercase text-on-surface-variant">DATA AGE:</span>
          <span className={`font-mono-data-sm text-mono-data-sm ${price ? 'text-primary' : 'text-on-surface-variant'}`}>{formatAge(price?.ageSeconds)}</span>
          <span className="text-on-surface-variant">•</span>
          <span className="font-label-caps text-label-caps uppercase text-on-surface-variant">EXECUTION DESK:</span>
          <span className="font-mono-data-sm text-mono-data-sm text-secondary">PAPER TRADING (SIMULATED)</span>
        </div>
        <div className="flex items-center gap-space-md">
          <div className="inline-flex items-center gap-space-xs">
            <span className="font-label-caps text-label-caps text-on-surface-variant uppercase">OLLAMA CORE:</span>
            <span className="font-mono-data-sm text-mono-data-sm text-on-surface-variant">NOT MONITORED</span>
          </div>
          <div className="inline-flex items-center gap-space-xs">
            <span className="font-label-caps text-label-caps text-on-surface-variant uppercase">DB:</span>
            <span className={`font-mono-data-sm text-mono-data-sm ${dbTone}`} data-testid="db-status">{dbText}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
