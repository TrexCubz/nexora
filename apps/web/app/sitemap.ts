import type { MetadataRoute } from 'next';
import { isIndexable, siteUrl } from '@/lib/site';

export const dynamic = 'force-dynamic';

export default function sitemap(): MetadataRoute.Sitemap {
  if (!isIndexable()) return [];
  return [{ url: `${siteUrl()}/`, changeFrequency: 'daily', priority: 1 }];
}
