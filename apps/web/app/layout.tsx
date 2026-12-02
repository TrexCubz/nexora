import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { BrowserTelemetry } from '@/components/BrowserTelemetry';
import { TerminalHeader } from '@/components/TerminalHeader';
import { isIndexable, siteUrl } from '@/lib/site';
import './globals.css';

const description = 'NEXORA is a Bitcoin paper-trading terminal: live market data, simulated trading and AI market analysis. Simulated trading only; no real funds.';

export const metadata: Metadata = {
  metadataBase: siteUrl() ? new URL(siteUrl()!) : undefined,
  title: { default: 'NEXORA Institutional Terminal', template: '%s | NEXORA' },
  description,
  applicationName: 'NEXORA',
  keywords: ['NEXORA', 'Bitcoin', 'paper trading', 'BTC', 'trading terminal', 'simulated trading'],
  openGraph: { type: 'website', siteName: 'NEXORA', title: 'NEXORA Institutional Terminal', description },
  twitter: { card: 'summary', title: 'NEXORA Institutional Terminal', description },
  // Evaluated at build time: build production with NEXORA_ENV=production and NEXORA_SITE_URL set.
  robots: isIndexable() ? { index: true, follow: true } : { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        {/* Same font sources as the Stitch export. */}
        <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=swap" rel="stylesheet" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@100..900&display=swap" rel="stylesheet" />
      </head>
      <body className="bg-surface font-body-sm text-body-sm text-on-surface antialiased">
        <BrowserTelemetry />
        <TerminalHeader />
        {children}
      </body>
    </html>
  );
}
