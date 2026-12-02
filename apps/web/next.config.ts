import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Loaded with Node's require instead of bundled, so the auto-instrumentation started by the preload can patch them.
  serverExternalPackages: ['pg', 'pino', '@nexora/telemetry'],
  poweredByHeader: false,
};

export default nextConfig;
