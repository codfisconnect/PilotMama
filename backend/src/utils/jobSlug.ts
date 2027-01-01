import { cleanCompanyName } from './companyNameDisplay.js';
import { isChennaiAreaJob } from './chennaiArea.js';

/**
 * Canonical public job URL: https://pilotmama.in/jobs/<uuid>-<slug>
 * The uuid is the identity; the slug is decoration for humans/Google.
 * A wrong/old slug still resolves (canonical tag points at the current
 * slug), so title edits never break shared links.
 */
export const SITE_ORIGIN = 'https://pilotmama.in';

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
  companyName?: string | null;
  location?: string | null;
  city?: string | null;
  stateProvince?: string | null;
}

export function jobSlug(job: SluggableJob): string {
  const company = cleanCompanyName(job.company?.name || job.companyName || '');
  // Chennai jobs say so in the slug (SEO); other India jobs of a gated
  // company use their own city so the URL never claims a false location.
  const place = isChennaiAreaJob(job)
    ? 'chennai'
    : slugify(job.city || (job.location || '').split(/[,;|/]/)[0], 30) || 'india';
  const parts = [slugify(job.title, 50), slugify(company, 30), place].filter(Boolean);
  return parts.join('-');
}

export function jobPath(job: SluggableJob): string {
  const slug = jobSlug(job);
  return slug ? `/jobs/${job.id}-${slug}` : `/jobs/${job.id}`;
}

export function jobCanonicalUrl(job: SluggableJob): string {
  return `${SITE_ORIGIN}${jobPath(job)}`;
}

const UUID_PREFIX = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:-|$)/;

/** Extract the job uuid from a `/jobs/<uuid>-<slug>` path segment. */
export function jobIdFromSlugParam(param?: string | null): string | null {
  if (!param) return null;
  const match = decodeURIComponent(param).match(UUID_PREFIX);
  return match ? match[1].toLowerCase() : null;
}
