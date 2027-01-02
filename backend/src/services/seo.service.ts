import { prisma } from '../database/prisma.js';
import { PublicGateService, isPublicJob } from './publicGate.service.js';
import { JobRepositoryV1, isCandidateVisibleJob, jobListSelect } from '../repositories/job.repository.js';
import { cleanCompanyName, isJunkCompanyName } from '../utils/companyNameDisplay.js';
import { dedupeJobs, descriptionIsThin } from './jobSearchRanking.js';
import { jobPath, jobCanonicalUrl, SITE_ORIGIN } from '../utils/jobSlug.js';
import { chennaiAreaLabel, isChennaiAreaJob } from '../utils/chennaiArea.js';
import { jobOrderByForSort } from './jobOrdering.js';

/**
 * SEO P0 (2 Jan 2027): public Chennai landing data, robots.txt,
 * sitemap.xml and server-rendered job pages for crawlers/share bots.
 * Humans get the SPA at the same canonical URL (Vercel rewrite sends
 * known bot user-agents here); both render the same job.
 *
 * Expired/gated-out job HTML returns 410 Gone (deliberate removal —
 * Google drops it faster than 404); unknown ids return 404. The public
 * JSON detail API returns 404 for gated-out jobs (see jobQuery).
 */

export function escapeHtml(value?: string | null): string {
  return (value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildRobotsTxt(): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    'Disallow: /profile',
    'Disallow: /applications',
    'Disallow: /saved-jobs',
    'Disallow: /resumes',
    'Disallow: /studio',
    'Disallow: /settings',
    'Disallow: /employer',
    'Disallow: /interview',
    'Disallow: /career',
    'Disallow: /agent',
    '',
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    ''
  ].join('\n');
}

export interface SitemapEntry { loc: string; lastmod?: Date | string | null }

export function buildSitemapXml(entries: SitemapEntry[]): string {
  const urls = entries.map(e => {
    const lastmod = e.lastmod
      ? `\n    <lastmod>${new Date(e.lastmod).toISOString().slice(0, 10)}</lastmod>`
      : '';
    return `  <url>\n    <loc>${escapeHtml(e.loc)}</loc>${lastmod}\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

const EMPLOYMENT_TYPE_SCHEMA: Record<string, string> = {
  FULL_TIME: 'FULL_TIME',
  PART_TIME: 'PART_TIME',
  CONTRACT: 'CONTRACTOR',
  INTERNSHIP: 'INTERN',
  TEMPORARY: 'TEMPORARY'
};

/**
 * JobPosting JSON-LD with real fields only. employmentType is mostly a
 * FULL_TIME default in ingestion (audit), so it is emitted only for
 * employer/staff postings where a human chose it; salary only when both
 * bounds and a currency are present. validThrough derives from
 * lastSeenAt + 14-day grace (the expiry window), never invented dates.
 */
export function buildJobPostingJsonLd(job: any): Record<string, unknown> {
  const companyName = cleanCompanyName(job.company?.name || '');
  const datePosted = job.sourcePublishedAt || job.postedAt || job.firstDiscoveredAt || job.firstSeenAt;
  const lastSeen = job.lastSeenAt ? new Date(job.lastSeenAt) : null;
  const validThrough = lastSeen
    ? new Date(lastSeen.getTime() + 14 * 24 * 60 * 60 * 1000)
    : null;
  const description = [job.description, ...(job.responsibilities || []), ...(job.requirements || [])]
    .filter(Boolean)
    .join('\n')
    .slice(0, 20000);
  const isRemote = (job.remoteType || '').toUpperCase() === 'REMOTE';

  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: job.title,
    description,
    datePosted: datePosted ? new Date(datePosted).toISOString() : undefined,
    validThrough: validThrough ? validThrough.toISOString() : undefined,
    hiringOrganization: {
      '@type': 'Organization',
      name: companyName,
      ...(job.company?.officialDomain
        ? { sameAs: `https://${String(job.company.officialDomain).replace(/^https?:\/\//, '')}` }
        : {}),
      ...(job.company?.logoUrl ? { logo: job.company.logoUrl } : {})
    },
    url: jobCanonicalUrl(job),
    identifier: { '@type': 'PropertyValue', name: 'Pilot Mama', value: job.id }
  };

  if (isRemote) {
    jsonLd.jobLocationType = 'TELECOMMUTE';
    jsonLd.applicantLocationRequirements = { '@type': 'Country', name: 'India' };
  } else {
    jsonLd.jobLocation = {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        addressLocality: job.city || (isChennaiAreaJob(job) ? 'Chennai' : undefined),
        addressRegion: job.stateProvince || undefined,
        addressCountry: 'IN'
      }
    };
  }

  const humanChosenType = job.createdVia && job.createdVia !== 'INGESTED';
  if (humanChosenType && EMPLOYMENT_TYPE_SCHEMA[job.employmentType]) {
    jsonLd.employmentType = EMPLOYMENT_TYPE_SCHEMA[job.employmentType];
  }

  const salaryMin = job.salaryMin != null ? Number(job.salaryMin) : null;
  const salaryMax = job.salaryMax != null ? Number(job.salaryMax) : null;
  if (salaryMin && salaryMax && job.salaryCurrency) {
    jsonLd.baseSalary = {
      '@type': 'MonetaryAmount',
      currency: job.salaryCurrency,
      value: { '@type': 'QuantitativeValue', minValue: salaryMin, maxValue: salaryMax, unitText: 'YEAR' }
    };
  }
  return jsonLd;
}

function pageShell(input: {
  title: string;
  description: string;
  canonical: string;
  bodyHtml: string;
  jsonLd?: Record<string, unknown>;
}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(input.title)}</title>
<meta name="description" content="${escapeHtml(input.description)}" />
<link rel="canonical" href="${escapeHtml(input.canonical)}" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${escapeHtml(input.title)}" />
<meta property="og:description" content="${escapeHtml(input.description)}" />
<meta property="og:url" content="${escapeHtml(input.canonical)}" />
<meta property="og:image" content="${SITE_ORIGIN}/brand/pilot-mama-og.png" />
<meta name="twitter:card" content="summary_large_image" />
${input.jsonLd ? `<script type="application/ld+json">${JSON.stringify(input.jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;color:#111827;background:#fff}main{max-width:760px;margin:0 auto;padding:24px 16px 48px}a{color:#1d4ed8}.meta{color:#4b5563}.apply{display:inline-block;background:#111827;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:600;margin:16px 8px 16px 0}.share{display:inline-block;border:1px solid #d1d5db;padding:11px 18px;border-radius:10px;text-decoration:none;color:#111827}pre{white-space:pre-wrap;font:inherit;line-height:1.6}</style>
</head>
<body><main>${input.bodyHtml}</main></body>
</html>`;
}

export function renderJobHtml(job: any): string {
  const companyName = cleanCompanyName(job.company?.name || '');
  const place = job.location || job.city || 'Chennai';
  const title = `${job.title} at ${companyName} in ${place} | Pilot Mama`;
  const description = `${job.title} job at ${companyName}, ${place}. Apply on Pilot Mama — latest jobs in Chennai from companies hiring now.`.slice(0, 300);
  const canonical = jobCanonicalUrl(job);
  const shareText = encodeURIComponent(`${job.title} at ${companyName} (${place}) — apply here: ${canonical}`);
  const body = `
<p><a href="${SITE_ORIGIN}/">Pilot Mama — Jobs in Chennai</a></p>
<h1>${escapeHtml(job.title)}</h1>
<p class="meta"><strong>${escapeHtml(companyName)}</strong> · ${escapeHtml(place)}</p>
<p>
  <a class="apply" href="${escapeHtml(canonical)}">Apply on Pilot Mama</a>
  <a class="share" href="https://wa.me/?text=${shareText}" rel="noopener">Share on WhatsApp</a>
</p>
<pre>${escapeHtml(job.description || '')}</pre>
${(job.requirements || []).length ? `<h2>Requirements</h2><ul>${job.requirements.map((r: string) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>` : ''}
<p><a href="${SITE_ORIGIN}/companies/${escapeHtml(job.company?.id || '')}">More jobs at ${escapeHtml(companyName)}</a> · <a href="${SITE_ORIGIN}/jobs">All jobs</a></p>`;
  return pageShell({ title, description, canonical, bodyHtml: body, jsonLd: buildJobPostingJsonLd(job) });
}

export function renderGoneHtml(): string {
  return pageShell({
    title: 'Job no longer available | Pilot Mama',
    description: 'This job is no longer available. Browse the latest jobs in Chennai on Pilot Mama.',
    canonical: `${SITE_ORIGIN}/jobs`,
    bodyHtml: `<h1>This job is no longer available</h1>
<p>It may have closed or the company may not be hiring in Chennai right now.</p>
<p><a class="apply" href="${SITE_ORIGIN}/">Browse latest Jobs in Chennai</a></p>`
  });
}

export class SeoService {
  /** Landing payload for the public logged-out home page. */
  public static async getLandingData() {
    const gate = await PublicGateService.getSnapshot();
    const [latestChennaiJobs, topCompanyRows] = await Promise.all([
      prisma.job.findMany({
        where: { id: { in: [...gate.chennaiJobIds] } },
        orderBy: jobOrderByForSort('latest') as any,
        // Over-fetch so exact duplicates can be collapsed to 12.
        take: 36,
        select: { ...(jobListSelect as any), description: true }
      }),
      prisma.company.findMany({
        where: {
          id: {
            in: [...gate.chennaiCountByCompany.entries()]
              .sort((a, b) => b[1] - a[1])
              // Over-fetch: junk/title-like company names are excluded
              // below (audit: "Component Specialist - Converter
              // Control Job Details" was a top company).
              .slice(0, 36)
              .map(([id]) => id)
          }
        },
        select: { id: true, name: true, logoUrl: true, industry: true }
      })
    ]);
    const topCompanies = topCompanyRows
      .filter(c => !isJunkCompanyName(c.name))
      .map(c => ({
        id: c.id,
        name: cleanCompanyName(c.name),
        logoUrl: c.logoUrl,
        industry: c.industry,
        chennaiJobCount: gate.chennaiCountByCompany.get(c.id) || 0,
        activeJobCount: gate.publicCountByCompany.get(c.id) || 0
      }))
      .sort((a, b) => b.chennaiJobCount - a.chennaiJobCount)
      .slice(0, 12);
    // Area links only where real volume exists (>=10 jobs); dedicated
    // category/area landing pages are deferred until counts justify
    // them (no thin doorway pages).
    const areas = [...gate.areaCounts.entries()]
      .filter(([, count]) => count >= 10)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([term, count]) => ({ term, label: chennaiAreaLabel(term), count }));

    return {
      chennaiJobCount: gate.chennaiJobIds.size,
      totalPublicJobs: gate.publicJobIds.size,
      companyCount: gate.gatedCompanyIds.size,
      latestChennaiJobs: dedupeJobs(
        (latestChennaiJobs as any[]).map(j => ({
          ...j,
          companyName: j.company?.name,
          company: j.company ? { ...j.company, name: cleanCompanyName(j.company.name) } : j.company,
          descriptionIsThin: descriptionIsThin(j.title, j.description),
          url: jobPath(j)
        }))
      )
        .slice(0, 12)
        .map(({ description, companyName, ...j }: any) => j),
      topCompanies,
      areas
    };
  }

  /** Sitemap: landing + browse + gated companies + Chennai jobs (cap 45k). */
  public static async getSitemapXml(): Promise<string> {
    const gate = await PublicGateService.getSnapshot();
    const [companies, chennaiJobs] = await Promise.all([
      prisma.company.findMany({
        where: { id: { in: [...gate.gatedCompanyIds] }, status: 'ACTIVE' },
        select: { id: true, updatedAt: true },
        take: 5000
      }),
      prisma.job.findMany({
        where: { id: { in: [...gate.chennaiJobIds] } },
        orderBy: jobOrderByForSort('latest') as any,
        take: 45000,
        select: {
          id: true, title: true, location: true, city: true,
          stateProvince: true, updatedAt: true,
          company: { select: { name: true } }
        }
      })
    ]);
    const entries: SitemapEntry[] = [
      { loc: `${SITE_ORIGIN}/` },
      { loc: `${SITE_ORIGIN}/jobs` },
      { loc: `${SITE_ORIGIN}/companies` },
      ...companies.map(c => ({ loc: `${SITE_ORIGIN}/companies/${c.id}`, lastmod: c.updatedAt })),
      ...(chennaiJobs as any[]).map(j => ({
        loc: `${SITE_ORIGIN}${jobPath(j)}`,
        lastmod: j.updatedAt
      }))
    ];
    return buildSitemapXml(entries);
  }

  /** Bot/share HTML for one job: 200 public, 410 gone/gated, 404 unknown. */
  public static async getJobHtml(jobId: string): Promise<{ status: number; html: string }> {
    const job = await JobRepositoryV1.findById(jobId);
    if (!job) return { status: 404, html: renderGoneHtml() };
    const gate = await PublicGateService.getSnapshot();
    if (!isCandidateVisibleJob(job) || !isPublicJob(gate, job)) {
      return { status: 410, html: renderGoneHtml() };
    }
    return { status: 200, html: renderJobHtml(job) };
  }
}
