import { test } from 'node:test';
import assert from 'node:assert';
import { isChennaiAreaJob, chennaiAreaTerm } from '../utils/chennaiArea.js';
import { buildGateSnapshot, isPublicJob, publicGateJobWhere } from '../services/publicGate.service.js';
import { LocationFilterService } from '../services/locationFilter.service.js';
import { cleanCompanyName } from '../utils/companyNameDisplay.js';
import { jobSlug, jobPath, jobIdFromSlugParam } from '../utils/jobSlug.js';
import {
  buildRobotsTxt,
  buildSitemapXml,
  buildJobPostingJsonLd,
  renderJobHtml,
  renderGoneHtml
} from '../services/seo.service.js';
import { discoveredJobsHaveChennai, rawJobLocationInput } from '../services/sourcePause.service.js';

test('Chennai-area predicate: audit terms count, other TN/generic/remote do not', () => {
  for (const input of [
    { location: 'Chennai, Tamil Nadu, India' },
    { location: 'Bengaluru; Chennai' }, // multi-location incl. Chennai
    { location: 'Sholinganallur, Tamil Nadu' },
    { location: 'OMR, India' },
    { location: 'Sriperumbudur' },
    { location: 'Mahindra World City' },
    { city: 'Chennai' },
    { location: 'Royapettah, Chennai' },
    { location: 'GST Road, Chennai' },
    { location: 'Madras' }
  ]) {
    assert.strictEqual(isChennaiAreaJob(input), true, JSON.stringify(input));
  }
  for (const input of [
    { location: 'Coimbatore, Tamil Nadu, India' },
    { location: 'Madurai, India' },
    { location: 'Hosur, Tamil Nadu' },
    { location: 'Tamil Nadu, India' }, // generic TN alone
    { location: 'India' },
    { location: 'Remote, India' },
    { location: 'Bengaluru, Karnataka, India' },
    { location: 'GST Road, Bengaluru' }, // GST Road without Chennai/TN context
    { location: '' },
    {}
  ]) {
    assert.strictEqual(isChennaiAreaJob(input), false, JSON.stringify(input));
  }
  // Term boundary: 'padi' must not match inside another word.
  assert.strictEqual(chennaiAreaTerm({ location: 'Upadhyay Nagar, Pune' }), null);
  assert.strictEqual(chennaiAreaTerm({ location: 'Padi, Chennai' }), 'chennai');
});

test('Gate snapshot: Chennai company shows all India jobs, drops non-India; no-Chennai company hidden', () => {
  const rows = [
    { id: 'j1', companyId: 'acme', location: 'Chennai, India' },
    { id: 'j2', companyId: 'acme', location: 'Pune, Maharashtra, India' },
    { id: 'j3', companyId: 'acme', location: 'Remote, India', remoteType: 'REMOTE' },
    { id: 'j4', companyId: 'acme', location: 'Pittsburgh, PA, United States' }, // grandfathered world job
    { id: 'j5', companyId: 'beta', location: 'Bengaluru, India' }, // no Chennai -> hidden
    { id: 'j6', companyId: 'beta', location: 'Coimbatore, Tamil Nadu, India' },
    { id: 'j7', companyId: 'gamma', location: 'Sholinganallur' }, // Chennai-area qualifies gamma
    { id: 'j8', companyId: 'gamma', location: 'Hyderabad, Telangana, India' }
  ];
  const gate = buildGateSnapshot(rows as any);
  assert.deepStrictEqual([...gate.gatedCompanyIds].sort(), ['acme', 'gamma']);
  assert.deepStrictEqual([...gate.publicJobIds].sort(), ['j1', 'j2', 'j3', 'j7', 'j8']);
  assert.deepStrictEqual([...gate.nonIndiaJobIds], ['j4']);
  assert.strictEqual(gate.chennaiJobIds.size, 2);
  assert.strictEqual(isPublicJob(gate, { id: 'j2', companyId: 'acme' }), true);
  assert.strictEqual(isPublicJob(gate, { id: 'j4', companyId: 'acme' }), false);
  assert.strictEqual(isPublicJob(gate, { id: 'j5', companyId: 'beta' }), false);
  const where: any = publicGateJobWhere(gate);
  assert.deepStrictEqual(where.companyId.in.sort(), ['acme', 'gamma']);
  assert.deepStrictEqual(where.id.notIn, ['j4']); // smaller list chosen
});

test('Ingestion: india filter applies to grandfathered sources too; off override cannot widen', () => {
  const old = new Date('2026-11-28T00:00:00.000Z');
  assert.deepStrictEqual(
    LocationFilterService.resolveModeForSource({ sourceCreatedAt: old, globalMode: 'india' }),
    { mode: 'india', grandfathered: false }
  );
  assert.strictEqual(
    LocationFilterService.resolveModeForSource({
      override: 'off', overrideExplicit: true, sourceCreatedAt: old, globalMode: 'india'
    }).mode,
    'india'
  );
  // Narrower explicit override still honoured.
  assert.strictEqual(
    LocationFilterService.resolveModeForSource({
      override: 'chennai', overrideExplicit: true, sourceCreatedAt: old, globalMode: 'india'
    }).mode,
    'chennai'
  );
  // World job now filtered out under india; Remote-India kept.
  assert.strictEqual(LocationFilterService.evaluate({ location: 'Berlin, Germany' }, 'india').keep, false);
  assert.strictEqual(
    LocationFilterService.evaluate({ location: 'Remote, India', remoteType: 'REMOTE' }, 'india').keep,
    true
  );
});

test('Company display names: audit ugly names cleaned, normal names untouched', () => {
  assert.strictEqual(cleanCompanyName('VirtusaSearch results'), 'Virtusa');
  assert.strictEqual(cleanCompanyName('EXL Talent Acquisition Team'), 'EXL');
  assert.strictEqual(cleanCompanyName('Kotak Additional Career Site'), 'Kotak');
  assert.strictEqual(cleanCompanyName('Ihcltata'), 'IHCL');
  assert.strictEqual(cleanCompanyName('Marriott International Careers Search Jobs'), 'Marriott International');
  assert.strictEqual(cleanCompanyName('IDFC FIRST Bank Careers Site'), 'IDFC FIRST Bank');
  assert.strictEqual(cleanCompanyName('HCLTech'), 'HCLTech');
  assert.strictEqual(cleanCompanyName('Marriott International'), 'Marriott International');
  assert.strictEqual(cleanCompanyName('Acme Talent Acquisition Team'), 'Acme');
});

test('Job slug: uuid identity, Chennai place only for Chennai jobs', () => {
  const id = '123e4567-e89b-12d3-a456-426614174000';
  const chennaiJob = { id, title: 'Senior Engineer!', company: { name: 'VirtusaSearch results' }, location: 'Chennai, India' };
  assert.strictEqual(jobSlug(chennaiJob), 'senior-engineer-virtusa-chennai');
  assert.strictEqual(jobPath(chennaiJob), `/jobs/${id}-senior-engineer-virtusa-chennai`);
  assert.strictEqual(jobIdFromSlugParam(`${id}-anything-old-slug`), id);
  assert.strictEqual(jobIdFromSlugParam('not-a-uuid'), null);
  const puneJob = { id, title: 'Analyst', company: { name: 'Acme' }, location: 'Pune, India', city: 'Pune' };
  assert.strictEqual(jobSlug(puneJob), 'analyst-acme-pune');
});

test('SEO: robots, sitemap, JobPosting JSON-LD real fields only', () => {
  const robots = buildRobotsTxt();
  assert.ok(robots.includes('Sitemap: https://pilotmama.in/sitemap.xml'));
  assert.ok(robots.includes('Disallow: /admin'));

  const sitemap = buildSitemapXml([
    { loc: 'https://pilotmama.in/' },
    { loc: 'https://pilotmama.in/jobs/abc-x', lastmod: new Date('2027-01-02T00:00:00Z') }
  ]);
  assert.ok(sitemap.includes('<loc>https://pilotmama.in/</loc>'));
  assert.ok(sitemap.includes('<lastmod>2027-01-02</lastmod>'));

  const ingested: any = {
    id: '123e4567-e89b-12d3-a456-426614174000',
    title: 'Engineer',
    description: 'Build things.',
    responsibilities: [],
    requirements: ['TypeScript'],
    company: { id: 'c1', name: 'VirtusaSearch results', officialDomain: 'virtusa.com' },
    location: 'Chennai, India',
    city: 'Chennai',
    stateProvince: 'Tamil Nadu',
    remoteType: 'ON_SITE',
    employmentType: 'FULL_TIME', // defaulted in ingestion: must be omitted
    createdVia: 'INGESTED',
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    sourcePublishedAt: new Date('2027-01-01T00:00:00Z'),
    lastSeenAt: new Date('2027-01-02T00:00:00Z')
  };
  const jsonLd: any = buildJobPostingJsonLd(ingested);
  assert.strictEqual(jsonLd['@type'], 'JobPosting');
  assert.strictEqual(jsonLd.hiringOrganization.name, 'Virtusa');
  assert.strictEqual(jsonLd.employmentType, undefined);
  assert.strictEqual(jsonLd.baseSalary, undefined);
  assert.strictEqual(jsonLd.jobLocation.address.addressLocality, 'Chennai');
  assert.ok(jsonLd.validThrough > jsonLd.datePosted);
  assert.ok(jsonLd.url.startsWith('https://pilotmama.in/jobs/123e4567-'));

  const html = renderJobHtml(ingested);
  assert.ok(html.includes('application/ld+json'));
  assert.ok(html.includes('rel="canonical"'));
  assert.ok(html.includes('wa.me'));
  assert.ok(!html.includes('VirtusaSearch'));

  const gone = renderGoneHtml();
  assert.ok(gone.includes('no longer available'));
});

test('Probe evaluation: Chennai detection from raw discovered records', () => {
  assert.strictEqual(discoveredJobsHaveChennai([{ location: 'Pune, India' }, { location: 'Chennai, India' }]), true);
  assert.strictEqual(discoveredJobsHaveChennai([{ location: 'Pune, India' }]), false);
  assert.strictEqual(
    discoveredJobsHaveChennai([{ rawPayload: { displayLocation: 'Sholinganallur, Tamil Nadu' } }]),
    true
  );
  assert.deepStrictEqual(rawJobLocationInput({ cityName: 'Chennai' }), {
    location: undefined, city: 'Chennai', stateProvince: undefined
  });
});
