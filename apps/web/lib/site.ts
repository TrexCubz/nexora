// Public base URL of the deployed site (e.g. https://nexora.example.com), used for SEO metadata, robots and sitemap.
export function siteUrl(): string | undefined {
  const v = process.env.NEXORA_SITE_URL;
  return v ? v.replace(/\/$/, '') : undefined;
}

/** Only production on a real public URL is indexable; development and staging must never be. */
export function isIndexable(): boolean {
  return process.env.NEXORA_ENV === 'production' && Boolean(siteUrl());
}
