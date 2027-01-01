/** Mirror of backend utils/jobSlug.ts — canonical /jobs/<uuid>-<slug> URLs. */
export function slugify(value?: string | null, maxLength = 60): string {
  const slug = (value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= maxLength) return slug;
  return slug.slice(0, maxLength).replace(/-[^-]*$/, '').replace(/-+$/, '');
}

export interface SluggableJob {
  id: string;
  title: string;
  company?: { name?: string | null } | null;
  location?: string | null;
  city?: string | null;
  url?: string | null;
}

export function jobPath(job: SluggableJob): string {
  if (job.url && job.url.startsWith('/jobs/')) return job.url;
  const place = /chennai|sholinganallur|perungudi|thoraipakkam|navalur|siruseri|guindy|ambattur|tambaram|porur|velachery|adyar|sriperumbudur|oragadam|chengalpattu/i.test(
    `${job.location || ''} ${job.city || ''}`
  )
    ? 'chennai'
    : slugify(job.city || (job.location || '').split(/[,;|/]/)[0], 30) || 'india';
  const parts = [slugify(job.title, 50), slugify(job.company?.name, 30), place].filter(Boolean);
  return parts.length ? `/jobs/${job.id}-${parts.join('-')}` : `/jobs/${job.id}`;
}

const UUID_PREFIX = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:-|$)/;

export function jobIdFromSlugParam(param?: string | null): string | null {
  if (!param) return null;
  const match = decodeURIComponent(param).match(UUID_PREFIX);
  return match ? match[1].toLowerCase() : null;
}
