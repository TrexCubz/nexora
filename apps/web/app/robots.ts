import type { MetadataRoute } from 'next';
import { isIndexable, siteUrl } from '@/lib/site';

export const dynamic = 'force-dynamic'; // depends on runtime env (NEXORA_ENV, NEXORA_SITE_URL)

export default function robots(): MetadataRoute.Robots {
  if (!isIndexable()) return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/api/'] },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
