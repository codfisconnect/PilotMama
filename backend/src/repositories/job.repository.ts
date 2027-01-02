import { prisma } from '../database/prisma.js';
import { Job, JobStatus, EmployerJobStatus, RemoteType, EmploymentType, Prisma } from '@prisma/client';
import { NormalizedJobData } from '../services/jobNormalization.service.js';
import { logger } from '../utils/logger.js';
import { withApplicationType } from '../utils/applicationType.js';
import { env } from '../config/env.js';
import {
  tokenizeQuery, wordBoundaryPattern, tokenSearchesDescription,
  SCORE_WEIGHTS, FRESHER_TITLE_PATTERN, FRESHER_DESCRIPTION_PATTERN,
  INTERNSHIP_TITLE_PATTERN, descriptionIsThin, titleKeywords
} from '../services/jobSearchRanking.js';
import { PublicGateService, publicGateJobWhere } from '../services/publicGate.service.js';
import { cleanCompanyName, isJunkCompanyName } from '../utils/companyNameDisplay.js';
import { jobPath } from '../utils/jobSlug.js';

export interface JobSuggestionItem {
  label: string;
  value: string;
  category: 'SKILL' | 'TECHNOLOGY' | 'ROLE' | 'LOCATION' | 'COMPANY';
  id?: string;
  metadata?: any;
}

export interface JobFilterParams {
  query?: string;
  q?: string;
  title?: string;
  companyId?: string;
  companyName?: string;
  skill?: string;
  skills?: string[];
  roles?: string[];
  locations?: string[];
  companies?: string[];
  technologies?: string[];
  location?: string;
  country?: string;
  city?: string;
  remoteType?: RemoteType;
  employmentType?: EmploymentType;
  /** Public alias for employmentType, e.g. jobType=internship. */
  jobType?: string;
  /** Derived fresher filter (title/description/experienceMin<=1). */
  fresher?: boolean;
  experienceMin?: number;
  experienceMax?: number;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  postedAfter?: Date;
  postedBefore?: Date;
  sourceType?: string;
  status?: JobStatus;
  sortBy?: 'latest' | 'oldest' | 'salary' | 'relevance' | 'company' | 'location';
  page?: number;
  pageSize?: number;
  lightweight?: boolean;
  /**
   * Public Chennai gate (default true): only India jobs of companies
   * with a current Chennai-area opening. Admin/employer workspaces must
   * use their own scoped repositories, not disable this casually.
   */
  publicGate?: boolean;
  /** Restrict to Chennai-area jobs only (landing/latest surfaces). */
  chennaiOnly?: boolean;
}

/**
 * Candidate-visible jobs: ACTIVE and not an unpublished employer job.
 * Ingested jobs have organizationJobStatus=null; employer jobs are visible
 * only when PUBLISHED (DRAFT/PAUSED/CLOSED must never leak to candidates,
 * including legacy rows created ACTIVE while still DRAFT).
 */
export const candidateVisibleJobWhere: Prisma.JobWhereInput = {
  status: JobStatus.ACTIVE,
  OR: [
    { organizationJobStatus: null },
    { organizationJobStatus: EmployerJobStatus.PUBLISHED }
  ]
};

export function isCandidateVisibleJob(job: { status: JobStatus; organizationJobStatus?: EmployerJobStatus | null }): boolean {
  return job.status === JobStatus.ACTIVE &&
    (job.organizationJobStatus == null || job.organizationJobStatus === EmployerJobStatus.PUBLISHED);
}

/** Pure predicate (unit-testable): only ingested jobs from the given source expire. */
export function shouldExpireForSource(
  job: { status: JobStatus; createdVia?: string | null; jobSourceId?: string | null },
  jobSourceId: string
): boolean {
  return job.status === JobStatus.ACTIVE && job.createdVia === 'INGESTED' && job.jobSourceId === jobSourceId;
}

/** Pure predicate: stale expiry applies only to ingested jobs, never employer/staff postings. */
export function isStaleIngestedJob(
  job: { status: JobStatus; createdVia?: string | null; lastSeenAt: Date },
  cutoff: Date
): boolean {
  return job.status === JobStatus.ACTIVE && job.createdVia === 'INGESTED' && job.lastSeenAt < cutoff;
}

export type ReconciliationMode = 'prompt' | 'grace' | 'skip';

export interface ReconciliationDecisionInput {
  /** Discovery completeness: COMPLETE | PARTIAL | UNKNOWN | FAILED | undefined. */
  completeness?: string | null;
  /** Raw job records the career page returned this sync. */
  rawCount: number;
  /** Jobs kept/stored this sync. */
  seenCount: number;
  /** Jobs dropped by the location filter this sync. */
  filteredOut?: number;
  /** Authoritative total reported by the source, if any. */
  expectedJobCount?: number | null;
  /** ACTIVE ingested jobs this source/company had before this sync. */
  previousActiveCount: number;
}

/**
 * Decide what a source sync may do to jobs missing from it (Salman,
 * 24 Dec 2026: only active jobs displayed; a position gone from the
 * career page must not show on Pilot Mama — promptly, not after 14 days).
 *
 * - 'prompt': sync is trustworthy and complete enough, so a missing job
 *   has genuinely left the career page -> expire it now.
 * - 'skip': sync cannot prove absence (failed/empty/partial, or it
 *   returned suspiciously few records vs. what the source had, e.g.
 *   broken pagination) -> touch nothing; a bad sync must never wipe a
 *   source. Jobs stay until a trustworthy sync or admin action.
 * There is deliberately no time-grace path here: lastSeenAt age must not
 * mass-expire a long-unsynced source on its first imperfect re-sync.
 */
export function decideReconciliation(input: ReconciliationDecisionInput): { mode: ReconciliationMode; reason: string } {
  const { completeness, rawCount, seenCount, previousActiveCount } = input;
  const filteredOut = input.filteredOut || 0;
  const expected = input.expectedJobCount ?? null;

  if (rawCount <= 0) return { mode: 'skip', reason: 'empty-sync' };
  if (completeness === 'FAILED') return { mode: 'skip', reason: 'failed-sync' };
  if (completeness === 'PARTIAL') return { mode: 'skip', reason: 'partial-sync' };
  if (seenCount <= 0 && filteredOut <= 0) return { mode: 'skip', reason: 'nothing-mapped' };

  if (completeness === 'COMPLETE') {
    // COMPLETE means discovered >= reported total; double-check anyway.
    if (expected !== null && expected > 0 && rawCount < expected) {
      return { mode: 'skip', reason: 'complete-but-below-expected' };
    }
    return { mode: 'prompt', reason: 'complete-sync' };
  }

  // UNKNOWN completeness (no authoritative total): trust absence only when
  // the sync returned a sane volume vs. the source's previous inventory.
  // A career page that had 400 jobs and now returns 30 is a broken fetch,
  // not 370 closures. Small sources: any non-empty sync is sane.
  const saneFloor = previousActiveCount >= 10 ? Math.ceil(previousActiveCount * 0.5) : 1;
  if (rawCount < saneFloor) {
    return { mode: 'skip', reason: `suspiciously-small-sync:${rawCount}<${saneFloor}` };
  }
  if (expected !== null && expected > 0 && rawCount < Math.ceil(expected * 0.9)) {
    return { mode: 'skip', reason: 'below-expected-total' };
  }
  return { mode: 'prompt', reason: 'unknown-completeness-sane-volume' };
}

/** Slim list select: never ship full description/arrays/screening/contentHash in lists. */
export const jobListSelect = {
  id: true, companyId: true, title: true, location: true, country: true, city: true,
  stateProvince: true, remoteType: true, employmentType: true,
  salaryMin: true, salaryMax: true, salaryCurrency: true,
  experienceMin: true, experienceMax: true, education: true,
  sourceType: true, sourceName: true, sourceUrl: true, applicationUrl: true, externalJobId: true,
  status: true, organizationId: true, organizationJobStatus: true,
  createdVia: true, postedAt: true, sourcePublishedAt: true,
  firstDiscoveredAt: true, firstSeenAt: true, lastSeenAt: true,
  createdAt: true, updatedAt: true,
  company: { select: { id: true, name: true, officialDomain: true, careersUrl: true, logoUrl: true, industry: true } },
  skills: { select: { skill: { select: { id: true, name: true } } } }
} as const;

export function descriptionExcerpt(description?: string | null, max = 200): string {
  if (!description) return '';
  const clean = description.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean;
}

export class JobRepositoryV1 {
  /**
   * Find job by content hash (deduplication check)
   */
  public static async findByContentHash(contentHash: string): Promise<Job | null> {
    return prisma.job.findUnique({
      where: { contentHash },
      include: {
        company: true,
        skills: { include: { skill: true } }
      }
    });
  }

  /**
   * Find job by externalJobId and sourceType
   */
  public static async findByExternalId(sourceType: string, externalJobId: string): Promise<Job | null> {
    return prisma.job.findFirst({
      where: {
        sourceType: sourceType.toUpperCase(),
        externalJobId
      },
      include: {
        company: true,
        skills: { include: { skill: true } }
      }
    });
  }

  /**
   * Upsert job:
   * 1. Check if job with (sourceType, externalJobId) exists -> update freshness & attributes
   * 2. Else check if job with same contentHash exists -> update freshness
   * 3. Else insert new Job with associated JobSkill records
   */
  public static async upsertNormalizedJob(
    companyId: string,
    data: NormalizedJobData,
    jobSourceId?: string | null
  ): Promise<{ job: Job; isNew: boolean }> {
    let existing: Job | null = null;

    if (data.externalJobId) {
      existing = await prisma.job.findFirst({
        where: {
          sourceType: data.sourceType,
          externalJobId: data.externalJobId
        }
      });
    }

    if (!existing) {
      existing = await prisma.job.findUnique({
        where: { contentHash: data.contentHash }
      });
    }

    if (existing) {
      // Update freshness timestamps and sync mutable fields without overwriting verified publication dates or firstDiscoveredAt
      const updateData: any = {
        lastSeenAt: new Date(),
        lastCheckedAt: new Date(),
        status: JobStatus.ACTIVE,
        applicationUrl: data.applicationUrl || existing.applicationUrl,
        sourceUrl: data.sourceUrl || existing.sourceUrl,
        title: data.title,
        description: data.description,
        location: data.location || existing.location,
        country: data.country || existing.country,
        city: data.city || existing.city,
        stateProvince: data.stateProvince || existing.stateProvince,
        remoteType: data.remoteType,
        employmentType: data.employmentType,
        salaryMin: data.salaryMin !== undefined ? data.salaryMin : existing.salaryMin,
        salaryMax: data.salaryMax !== undefined ? data.salaryMax : existing.salaryMax,
        salaryCurrency: data.salaryCurrency || existing.salaryCurrency,
        experienceMin: data.experienceMin !== undefined ? data.experienceMin : existing.experienceMin,
        experienceMax: data.experienceMax !== undefined ? data.experienceMax : existing.experienceMax,
        // Link to the ingesting source when known; never unlink on a
        // source-less re-ingest, and never steal employer/staff jobs.
        ...(jobSourceId && (existing as any).createdVia === 'INGESTED' ? { jobSourceId } : {})
      };

      // Only update sourcePublishedAt if existing had no date and new verified date is found
      if ((existing as any).sourcePublishedAt === null && data.sourcePublishedAt) {
        updateData.sourcePublishedAt = data.sourcePublishedAt;
        updateData.postedAt = data.sourcePublishedAt;
        updateData.sourceDateField = data.sourceDateField;
        updateData.sourceDatePrecision = data.sourceDatePrecision;
        updateData.sourceTimezone = data.sourceTimezone;
        updateData.dateSourceType = data.dateSourceType;
        updateData.rawPostingDate = data.rawPostingDate;
      }

      const updated = await prisma.job.update({
        where: { id: existing.id },
        data: updateData
      });
      return { job: updated, isNew: false };
    }

    // Create new Job: DO NOT fabricate postedAt or substitute new Date()!
    const effectivePublishedAt = data.sourcePublishedAt || (data.postedAt ? new Date(data.postedAt) : null);
    const effectiveDiscoveredAt = data.firstDiscoveredAt || new Date();

    const created = await prisma.job.create({
      data: {
        companyId,
        externalJobId: data.externalJobId,
        sourceType: data.sourceType,
        sourceName: data.sourceName,
        sourceUrl: data.sourceUrl,
        applicationUrl: data.applicationUrl,
        title: data.title,
        description: data.description,
        responsibilities: data.responsibilities,
        requirements: data.requirements,
        preferredQualifications: data.preferredQualifications,
        location: data.location,
        country: data.country,
        city: data.city,
        stateProvince: data.stateProvince,
        remoteType: data.remoteType,
        employmentType: data.employmentType,
        salaryMin: data.salaryMin,
        salaryMax: data.salaryMax,
        salaryCurrency: data.salaryCurrency,
        experienceMin: data.experienceMin,
        experienceMax: data.experienceMax,
        education: data.education,
        postedAt: effectivePublishedAt,
        sourcePublishedAt: effectivePublishedAt,
        firstDiscoveredAt: effectiveDiscoveredAt,
        sourceDateField: data.sourceDateField || null,
        sourceDatePrecision: data.sourceDatePrecision || (effectivePublishedAt ? 'EXACT_TIMESTAMP' : 'UNAVAILABLE'),
        sourceTimezone: data.sourceTimezone || null,
        dateSourceType: data.dateSourceType || 'ATS_API',
        rawPostingDate: data.rawPostingDate || null,
        firstSeenAt: effectiveDiscoveredAt,
        lastSeenAt: effectiveDiscoveredAt,
        lastCheckedAt: new Date(),
        contentHash: data.contentHash,
        status: JobStatus.ACTIVE,
        // Cast: generated client may lag schema in offline sandboxes; CI regenerates.
        ...({ jobSourceId: jobSourceId || null } as any)
      }
    });

    // Link skills
    if (data.skills && data.skills.length > 0) {
      for (const skillItem of data.skills) {
        try {
          const canonicalSkill = await prisma.skill.upsert({
            where: { name: skillItem.name },
            create: { name: skillItem.name, category: 'TECHNICAL' },
            update: {}
          });

          await prisma.jobSkill.upsert({
            where: {
              jobId_skillId: {
                jobId: created.id,
                skillId: canonicalSkill.id
              }
            },
            create: {
              jobId: created.id,
              skillId: canonicalSkill.id,
              skillType: skillItem.type
            },
            update: {
              skillType: skillItem.type
            }
          });
        } catch {
          // Ignore individual skill conflict during concurrent insertion
        }
      }
    }

    // Trigger asynchronous job alert relevance evaluation for genuinely new job
    import('../services/jobAlert.service.js')
      .then(({ JobAlertService }) => JobAlertService.evaluateAndEnqueue(created))
      .catch(err => {
        logger.warn(`[JobRepository] Background job alert evaluation skipped: ${err.message}`);
      });

    return { job: created, isNew: true };
  }

  /**
   * Find job by ID with full details (excluding sensitive internals)
   */
  public static async findById(id: string) {
    return prisma.job.findUnique({
      where: { id },
      include: {
        company: {
          select: {
            id: true,
            name: true,
            officialDomain: true,
            careersUrl: true,
            industry: true,
            country: true,
            description: true,
            logoUrl: true
          }
        },
        skills: {
          include: {
            skill: {
              select: {
                id: true,
                name: true,
                category: true
              }
            }
          }
        }
      }
    });
  }

  /**
   * Search and filter jobs using PostgreSQL indexes and pagination
   */
  /**
   * Fast autocomplete suggestions across Skills, Roles, Locations, and Companies
   */
  public static async getSuggestions(query: string, categories?: string[]): Promise<JobSuggestionItem[]> {
    const q = query.trim();
    if (!q || q.length < 2) return [];
    // Suggestions are a public surface: same Chennai gate as search.
    const gate = await PublicGateService.getSnapshot();
    const gateWhere = publicGateJobWhere(gate) as any;

    const cats = categories && categories.length > 0 ? categories.map(c => c.toUpperCase()) : ['SKILL', 'TECHNOLOGY', 'ROLE', 'LOCATION', 'COMPANY'];
    const results: JobSuggestionItem[] = [];
    const seenValues = new Set<string>();
    const promises: Promise<void>[] = [];

    // 1. SKILLS & TECHNOLOGIES
    if (cats.includes('SKILL') || cats.includes('TECHNOLOGY')) {
      promises.push(
        prisma.skill.findMany({
          where: { name: { contains: q, mode: 'insensitive' } },
          select: { id: true, name: true, category: true },
          take: 8
        }).then(skills => {
          for (const s of skills) {
            const key = `skill:${s.name.toLowerCase()}`;
            if (!seenValues.has(key)) {
              seenValues.add(key);
              const isTech = s.category === 'TOOL';
              results.push({
                label: s.name,
                value: s.name,
                category: isTech ? 'TECHNOLOGY' : 'SKILL',
                id: s.id
              });
            }
          }
        }).catch(() => {})
      );
    }

    // 2. ROLES / TITLES
    if (cats.includes('ROLE')) {
      promises.push(
        prisma.job.findMany({
          where: {
            title: { contains: q, mode: 'insensitive' },
            ...candidateVisibleJobWhere,
            ...gateWhere
          },
          select: { title: true },
          distinct: ['title'],
          take: 6
        }).then(jobs => {
          for (const j of jobs) {
            const key = `role:${j.title.toLowerCase()}`;
            if (!seenValues.has(key)) {
              seenValues.add(key);
              results.push({
                label: j.title,
                value: j.title,
                category: 'ROLE'
              });
            }
          }
        }).catch(() => {})
      );
    }

    // 3. LOCATIONS
    if (cats.includes('LOCATION')) {
      promises.push(
        prisma.job.findMany({
          where: {
            AND: [
              {
                OR: [
                  { location: { contains: q, mode: 'insensitive' } },
                  { city: { contains: q, mode: 'insensitive' } }
                ]
              },
              candidateVisibleJobWhere,
              gateWhere
            ]
          } as any,
          select: { location: true, city: true },
          distinct: ['location'],
          take: 6
        }).then(jobs => {
          for (const j of jobs) {
            const loc = j.location?.trim() || j.city?.trim();
            if (loc) {
              const key = `loc:${loc.toLowerCase()}`;
              if (!seenValues.has(key)) {
                seenValues.add(key);
                results.push({
                  label: loc,
                  value: loc,
                  category: 'LOCATION'
                });
              }
            }
          }
        }).catch(() => {})
      );
    }

    // 4. COMPANIES
    if (cats.includes('COMPANY')) {
      promises.push(
        prisma.company.findMany({
          where: { name: { contains: q, mode: 'insensitive' }, id: { in: [...gate.gatedCompanyIds] } },
          select: { id: true, name: true },
          take: 10
        }).then(companies => {
          for (const c of companies.filter(c => !isJunkCompanyName(c.name)).slice(0, 5)) {
            const key = `comp:${c.name.toLowerCase()}`;
            if (!seenValues.has(key)) {
              seenValues.add(key);
              results.push({
                label: cleanCompanyName(c.name),
                value: cleanCompanyName(c.name),
                category: 'COMPANY',
                id: c.id
              });
            }
          }
        }).catch(() => {})
      );
    }

    await Promise.all(promises);
    return results.slice(0, 15);
  }

  /**
   * Public job search (audit fix B, 2 Jan 2027).
   *
   * One raw-SQL pass over the gated set:
   * - Word-boundary token matching (Postgres `\y`): HR no longer
   *   matches Kotak sales codes/HRR, React no longer matches
   *   Reactive, intern no longer matches International. Title/company/
   *   skill/location are trigram-indexed; description is scanned only
   *   for tokens of length >= 4 (short tokens there are noise) and
   *   only inside the already-gated company set.
   * - Relevance: title > skill > company > location > description,
   *   plus a Chennai-area boost (see jobSearchRanking.ts). Default
   *   order (no keyword, sortBy latest/relevance) is Chennai-area
   *   first, then latest posted — the audit found Bhiwadi/
   *   Muzaffarnagar/Dehradun on top for a Chennai product.
   * - Exact duplicates (normalised title + company + location) are
   *   collapsed with DISTINCT ON, keeping the best-ranked copy;
   *   count(*) OVER () gives the deduped total for pagination.
   * - fresher=true and internship jobType are derived from
   *   title/description/experienceMin because ingested
   *   employmentType/experience fields are mostly defaults/null
   *   (internship filter returned 0, fresher returned 4).
   * - Non-India country filters are ignored: public jobs are
   *   India-only by gate, so country=US previously returned a dead 0.
   * - location=Chennai means the whole Chennai area (same set as the
   *   landing count), fixing landing 4,502 vs filter 4,259.
   */
  public static async searchJobs(params: JobFilterParams) {
    const page = Math.max(1, params.page || 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize || 20));
    const skip = (page - 1) * pageSize;

    const gate = await PublicGateService.getSnapshot();
    const conditions: Prisma.Sql[] = [
      Prisma.sql`j.status = 'ACTIVE'`,
      Prisma.sql`(j.organization_job_status IS NULL OR j.organization_job_status::text = 'PUBLISHED')`
    ];
    // Id sets travel as one JSON param each (ANY over jsonb elements)
    // instead of thousands of bind parameters.
    const idSet = (ids: Set<string>) =>
      Prisma.sql`(SELECT jsonb_array_elements_text(${JSON.stringify([...ids])}::jsonb))`;

    if (params.publicGate !== false) {
      conditions.push(Prisma.sql`j.company_id = ANY(${idSet(gate.gatedCompanyIds)})`);
      if (params.chennaiOnly) {
        conditions.push(Prisma.sql`j.id = ANY(${idSet(gate.chennaiJobIds)})`);
      } else if (gate.nonIndiaJobIds.size <= gate.publicJobIds.size) {
        conditions.push(Prisma.sql`j.id <> ALL(${idSet(gate.nonIndiaJobIds)})`);
      } else {
        conditions.push(Prisma.sql`j.id = ANY(${idSet(gate.publicJobIds)})`);
      }
    } else if (params.chennaiOnly) {
      conditions.push(Prisma.sql`j.id = ANY(${idSet(gate.chennaiJobIds)})`);
    }

    const likeContains = (value: string) =>
      `%${value.trim().replace(/[%_\\]/g, '\\$&')}%`;
    const skillMatch = (skill: string) => {
      const pattern = wordBoundaryPattern(skill.trim());
      return Prisma.sql`(EXISTS (
        SELECT 1 FROM job_skills js JOIN skills s ON s.id = js.skill_id
        WHERE js.job_id = j.id AND s.name ~* ${pattern}
      ) OR j.title ~* ${pattern})`;
    };

    // Free text: AND across tokens, OR across fields, word boundaries.
    const freeText = (params.q || params.query)?.trim();
    const tokens = tokenizeQuery(freeText);
    const scoreParts: Prisma.Sql[] = [
      Prisma.sql`(CASE WHEN j.id = ANY(${idSet(gate.chennaiJobIds)}) THEN ${SCORE_WEIGHTS.chennaiBoost} ELSE 0 END)`
    ];
    if (freeText && tokens.length > 1) {
      scoreParts.push(
        Prisma.sql`(CASE WHEN j.title ~* ${wordBoundaryPattern(freeText)} THEN ${SCORE_WEIGHTS.phraseInTitle} ELSE 0 END)`
      );
    }
    for (const token of tokens) {
      const pattern = wordBoundaryPattern(token);
      const fieldMatches: Prisma.Sql[] = [
        Prisma.sql`j.title ~* ${pattern}`,
        Prisma.sql`c.name ~* ${pattern}`,
        Prisma.sql`EXISTS (
          SELECT 1 FROM job_skills js JOIN skills s ON s.id = js.skill_id
          WHERE js.job_id = j.id AND s.name ~* ${pattern}
        )`,
        Prisma.sql`(coalesce(j.location, '') ~* ${pattern} OR coalesce(j.city, '') ~* ${pattern})`
      ];
      scoreParts.push(
        Prisma.sql`(CASE WHEN j.title ~* ${pattern} THEN ${SCORE_WEIGHTS.title} ELSE 0 END)`,
        Prisma.sql`(CASE WHEN EXISTS (
          SELECT 1 FROM job_skills js JOIN skills s ON s.id = js.skill_id
          WHERE js.job_id = j.id AND s.name ~* ${pattern}
        ) THEN ${SCORE_WEIGHTS.skill} ELSE 0 END)`,
        Prisma.sql`(CASE WHEN c.name ~* ${pattern} THEN ${SCORE_WEIGHTS.company} ELSE 0 END)`,
        Prisma.sql`(CASE WHEN coalesce(j.location, '') ~* ${pattern} OR coalesce(j.city, '') ~* ${pattern} THEN ${SCORE_WEIGHTS.location} ELSE 0 END)`
      );
      if (tokenSearchesDescription(token)) {
        fieldMatches.push(Prisma.sql`j.description ~* ${pattern}`);
        scoreParts.push(
          Prisma.sql`(CASE WHEN j.description ~* ${pattern} THEN ${SCORE_WEIGHTS.description} ELSE 0 END)`
        );
      }
      conditions.push(Prisma.sql`(${Prisma.join(fieldMatches, ' OR ')})`);
    }

    const allSkills = [...(params.skills || []), ...(params.technologies || [])]
      .map(s => s.trim()).filter(Boolean);
    if (allSkills.length > 0) {
      conditions.push(Prisma.sql`(${Prisma.join(allSkills.map(skillMatch), ' OR ')})`);
    }
    if (params.skill?.trim()) {
      conditions.push(skillMatch(params.skill));
    }
    if (params.roles?.length) {
      conditions.push(Prisma.sql`(${Prisma.join(
        params.roles.map(r => Prisma.sql`j.title ~* ${wordBoundaryPattern(r.trim())}`),
        ' OR '
      )})`);
    }
    if (params.locations?.length) {
      conditions.push(Prisma.sql`(${Prisma.join(
        params.locations.map(loc => {
          const term = loc.trim().toLowerCase();
          if (term === 'chennai' || term === 'madras') {
            return Prisma.sql`j.id = ANY(${idSet(gate.chennaiJobIds)})`;
          }
          const like = likeContains(loc);
          return Prisma.sql`(j.location ILIKE ${like} OR j.city ILIKE ${like} OR j.state_province ILIKE ${like} OR j.country ILIKE ${like})`;
        }),
        ' OR '
      )})`);
    }
    if (params.companies?.length) {
      conditions.push(Prisma.sql`(${Prisma.join(
        params.companies.map(c => Prisma.sql`c.name ILIKE ${likeContains(c)}`),
        ' OR '
      )})`);
    }
    if (params.title?.trim()) {
      conditions.push(Prisma.sql`j.title ILIKE ${likeContains(params.title)}`);
    }
    if (params.companyId) {
      conditions.push(Prisma.sql`j.company_id = ${params.companyId}`);
    }
    if (params.companyName?.trim()) {
      conditions.push(Prisma.sql`c.name ILIKE ${likeContains(params.companyName)}`);
    }
    if (params.country?.trim()) {
      const country = params.country.trim().toLowerCase();
      const isIndia = country === 'india' || country === 'in' || country === 'ind';
      // Public jobs are India-only by gate; a non-India country option
      // is ignored instead of returning a dead-end 0 (audit fix B).
      if (isIndia && params.publicGate === false) {
        conditions.push(Prisma.sql`(j.country ILIKE '%india%' OR upper(coalesce(j.country, '')) = 'IN' OR j.location ILIKE '%india%')`);
      }
    }
    if (params.city?.trim()) {
      const like = likeContains(params.city);
      conditions.push(Prisma.sql`(j.city ILIKE ${like} OR j.location ILIKE ${like})`);
    }
    if (params.location?.trim()) {
      const term = params.location.trim().toLowerCase();
      if (term === 'chennai' || term === 'madras') {
        // Whole Chennai area, same set the landing counts.
        conditions.push(Prisma.sql`j.id = ANY(${idSet(gate.chennaiJobIds)})`);
      } else {
        const like = likeContains(params.location);
        conditions.push(Prisma.sql`(j.location ILIKE ${like} OR j.city ILIKE ${like})`);
      }
    }
    const validRemote = ['REMOTE', 'HYBRID', 'ON_SITE', 'UNKNOWN'];
    if (params.remoteType && validRemote.includes(params.remoteType)) {
      conditions.push(Prisma.sql`j.remote_type::text = ${params.remoteType}`);
    }
    // jobType is the public alias; internship matches intern titles
    // too because ingested employment_type is a FULL_TIME default.
    const rawJobType = (params.jobType || params.employmentType || '')
      .toString().trim().toUpperCase().replace(/[\s-]+/g, '_');
    if (rawJobType === 'INTERNSHIP' || rawJobType === 'INTERN') {
      conditions.push(Prisma.sql`(j.employment_type::text = 'INTERNSHIP' OR j.title ~* ${INTERNSHIP_TITLE_PATTERN})`);
    } else if (['FULL_TIME', 'PART_TIME', 'CONTRACT', 'TEMPORARY', 'OTHER'].includes(rawJobType)) {
      conditions.push(Prisma.sql`j.employment_type::text = ${rawJobType}`);
    }
    if (params.fresher) {
      conditions.push(Prisma.sql`(
        (j.experience_min IS NOT NULL AND j.experience_min <= 1)
        OR j.employment_type::text = 'INTERNSHIP'
        OR j.title ~* ${FRESHER_TITLE_PATTERN}
        OR j.description ~* ${FRESHER_DESCRIPTION_PATTERN}
      )`);
    }
    if (params.sourceType?.trim()) {
      conditions.push(Prisma.sql`j.source_type = ${params.sourceType.trim().toUpperCase()}`);
    }
    if (params.salaryCurrency?.trim()) {
      conditions.push(Prisma.sql`upper(coalesce(j.salary_currency, '')) = ${params.salaryCurrency.trim().toUpperCase()}`);
    }
    // Experience overlap semantics: experienceMax = "I have at most X
    // years" (never show a job requiring more; unknown stays visible
    // because ingested experience is mostly null), experienceMin =
    // "job should accept someone with at least X years".
    if (params.experienceMax !== undefined && Number.isFinite(params.experienceMax)) {
      conditions.push(Prisma.sql`(j.experience_min IS NULL OR j.experience_min <= ${params.experienceMax})`);
    }
    if (params.experienceMin !== undefined && Number.isFinite(params.experienceMin)) {
      conditions.push(Prisma.sql`(j.experience_max IS NULL OR j.experience_max >= ${params.experienceMin})`);
    }
    // Salary filters only match jobs that state a salary (honest:
    // almost no ingested job does; see audit).
    if (params.salaryMin !== undefined && Number.isFinite(params.salaryMin)) {
      conditions.push(Prisma.sql`coalesce(j.salary_max, j.salary_min) >= ${params.salaryMin}`);
    }
    if (params.salaryMax !== undefined && Number.isFinite(params.salaryMax)) {
      conditions.push(Prisma.sql`coalesce(j.salary_min, j.salary_max) <= ${params.salaryMax}`);
    }
    if (params.postedAfter) {
      conditions.push(Prisma.sql`j.posted_at >= ${params.postedAfter}`);
    }
    if (params.postedBefore) {
      conditions.push(Prisma.sql`j.posted_at <= ${params.postedBefore}`);
    }

    const rankOrder = Prisma.sql`score DESC, is_chennai DESC, posted_at DESC NULLS LAST, created_at DESC, id DESC`;
    const sortOrder =
      params.sortBy === 'oldest'
        ? Prisma.sql`posted_at ASC NULLS LAST, created_at ASC, id ASC`
        : params.sortBy === 'salary'
          ? Prisma.sql`salary_max DESC NULLS LAST, ${rankOrder}`
          : params.sortBy === 'company'
            ? Prisma.sql`company_name ASC, ${rankOrder}`
            : params.sortBy === 'location'
              ? Prisma.sql`location ASC NULLS LAST, ${rankOrder}`
              : rankOrder;

    const cte = Prisma.sql`
      WITH filtered AS (
        SELECT
          j.id, j.company_id, j.title, j.location, j.city,
          j.posted_at, j.created_at, j.salary_max,
          c.name AS company_name,
          (j.id = ANY(${idSet(gate.chennaiJobIds)})) AS is_chennai,
          (${Prisma.join(scoreParts, ' + ')}) AS score,
          trim(regexp_replace(lower(j.title), '[^a-z0-9]+', ' ', 'g')) AS norm_title,
          trim(regexp_replace(lower(coalesce(j.location, j.city, '')), '[^a-z0-9]+', ' ', 'g')) AS norm_location
        FROM jobs j
        JOIN companies c ON c.id = j.company_id
        WHERE ${Prisma.join(conditions, ' AND ')}
      ),
      deduped AS (
        SELECT DISTINCT ON (norm_title, company_id, norm_location) *
        FROM filtered
        ORDER BY norm_title, company_id, norm_location, ${sortOrder}
      )`;

    const rows = await prisma.$queryRaw<{ id: string; is_chennai: boolean; total: bigint }[]>(
      Prisma.sql`${cte}
        SELECT id, is_chennai, count(*) OVER () AS total
        FROM deduped
        ORDER BY ${sortOrder}
        LIMIT ${pageSize} OFFSET ${skip}`
    );

    let total = rows.length > 0 ? Number(rows[0].total) : 0;
    if (rows.length === 0 && page > 1) {
      const counted = await prisma.$queryRaw<{ total: bigint }[]>(
        Prisma.sql`${cte} SELECT count(*) AS total FROM deduped`
      );
      total = Number(counted[0]?.total || 0);
    }

    const orderedIds = rows.map(r => r.id);
    const chennaiById = new Map(rows.map(r => [r.id, r.is_chennai]));
    const rawItems = orderedIds.length
      ? await prisma.job.findMany({
          where: { id: { in: orderedIds } },
          // Slim list payload; description only for excerpt/thin flag.
          select: { ...jobListSelect, description: true }
        })
      : [];
    const byId = new Map((rawItems as any[]).map(j => [j.id, j]));

    const items = orderedIds
      .map(id => byId.get(id))
      .filter(Boolean)
      .map((j: any) => {
        const { description, ...rest } = j as any;
        const excerpt = descriptionExcerpt(description);
        if (rest.company?.name) rest.company = { ...rest.company, name: cleanCompanyName(rest.company.name) };
        return withApplicationType({
          ...rest,
          url: jobPath(rest),
          description: excerpt,
          descriptionExcerpt: excerpt,
          descriptionIsThin: descriptionIsThin(rest.title, description),
          isChennaiArea: chennaiById.get(rest.id) ?? false,
          responsibilities: [],
          requirements: [],
          preferredQualifications: [],
          screeningQuestions: []
        });
      });

    return {
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize)
      }
    };
  }

  /**
   * Similar Chennai-area jobs for the detail page: same company or
   * shared significant title keywords (word-boundary), Chennai-area
   * only, exact duplicates collapsed, best matches first.
   */
  public static async findSimilarChennaiJobs(
    job: { id: string; title: string; companyId: string },
    limit = 6
  ) {
    const gate = await PublicGateService.getSnapshot();
    const keywords = titleKeywords(job.title);
    const matchParts: Prisma.Sql[] = [Prisma.sql`j.company_id = ${job.companyId}`];
    const scoreParts: Prisma.Sql[] = [
      Prisma.sql`(CASE WHEN j.company_id = ${job.companyId} THEN 5 ELSE 0 END)`
    ];
    for (const keyword of keywords) {
      const pattern = wordBoundaryPattern(keyword);
      matchParts.push(Prisma.sql`j.title ~* ${pattern}`);
      scoreParts.push(
        Prisma.sql`(CASE WHEN j.title ~* ${pattern} THEN 10 ELSE 0 END)`
      );
    }
    const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      WITH candidates AS (
        SELECT
          j.id, j.company_id, j.posted_at, j.created_at,
          trim(regexp_replace(lower(j.title), '[^a-z0-9]+', ' ', 'g')) AS norm_title,
          trim(regexp_replace(lower(coalesce(j.location, j.city, '')), '[^a-z0-9]+', ' ', 'g')) AS norm_location,
          (${Prisma.join(scoreParts, ' + ')}) AS score
        FROM jobs j
        WHERE j.status = 'ACTIVE'
          AND (j.organization_job_status IS NULL OR j.organization_job_status::text = 'PUBLISHED')
          AND j.id <> ${job.id}
          AND j.id = ANY((SELECT jsonb_array_elements_text(${JSON.stringify([...gate.chennaiJobIds])}::jsonb)))
          AND (${Prisma.join(matchParts, ' OR ')})
      ),
      deduped AS (
        SELECT DISTINCT ON (norm_title, company_id, norm_location) *
        FROM candidates
        ORDER BY norm_title, company_id, norm_location,
          score DESC, posted_at DESC NULLS LAST, created_at DESC, id DESC
      )
      SELECT id FROM deduped
      ORDER BY score DESC, posted_at DESC NULLS LAST, created_at DESC, id DESC
      LIMIT ${Math.max(1, Math.min(20, limit))}`);

    const orderedIds = rows.map(r => r.id);
    if (orderedIds.length === 0) return [];
    const rawItems = await prisma.job.findMany({
      where: { id: { in: orderedIds } },
      select: jobListSelect as any
    });
    const byId = new Map((rawItems as any[]).map(j => [j.id, j]));
    return orderedIds
      .map(id => byId.get(id))
      .filter(Boolean)
      .map((j: any) => ({
        id: j.id,
        title: j.title,
        company: j.company
          ? { id: j.company.id, name: cleanCompanyName(j.company.name), logoUrl: j.company.logoUrl }
          : null,
        location: j.location,
        city: j.city,
        employmentType: j.employmentType,
        jobType: j.employmentType,
        remoteType: j.remoteType,
        workMode: j.remoteType,
        postedAt: j.postedAt,
        salaryMin: j.salaryMin != null ? Number(j.salaryMin) : null,
        salaryMax: j.salaryMax != null ? Number(j.salaryMax) : null,
        salaryCurrency: j.salaryCurrency,
        url: jobPath(j)
      }));
  }

  /**
   * Mark jobs as EXPIRED if not seen within the grace period (e.g. 14 days).
   *
   * Scope (2 Jan 2027): every INGESTED job, including jobs from sources
   * created before 2026-12-24 and legacy unlinked ingested jobs — the
   * grandfather exemption is removed with the Chennai-gate pivot, so a
   * world job whose source stops listing it (or stops syncing) ages out
   * like any other. Employer/staff postings never expire here; they are
   * managed by their owners. Rows are kept (status EXPIRED), so a later
   * sync that lists the job again reactivates it via upsert.
   */
  public static async expireStaleJobs(thresholdDays: number = env.JOB_EXPIRY_GRACE_DAYS): Promise<number> {
    const cutoffDate = new Date(Date.now() - thresholdDays * 24 * 60 * 60 * 1000);
    const result = await prisma.job.updateMany({
      where: {
        status: JobStatus.ACTIVE,
        createdVia: 'INGESTED',
        lastSeenAt: { lt: cutoffDate }
      },
      data: {
        status: JobStatus.EXPIRED
      }
    });
    return result.count;
  }

  /** Expire exactly the ingested jobs linked to a source (disable/delete). */
  public static async expireJobsForSource(jobSourceId: string): Promise<number> {
    const result = await (prisma.job as any).updateMany({
      where: { status: JobStatus.ACTIVE, createdVia: 'INGESTED', jobSourceId },
      data: { status: JobStatus.EXPIRED }
    });
    return result.count;
  }

  /**
   * Reconciles missing jobs specifically for a company and sourceType.
   * NEVER expires jobs from other companies or sources, and never touches
   * employer/staff postings (createdVia must be INGESTED). When jobSourceId
   * is given, scope is that source plus legacy unlinked ingested jobs of
   * the same company+sourceType (pre-P2 rows), so old world jobs still
   * expire when they leave the career page.
   *
   * mode 'prompt' (default for sync callers via decideReconciliation):
   * a missing job expires immediately — it is no longer on the career
   * page, so it must not display. mode 'grace': legacy behaviour, expire
   * only if lastSeenAt is older than graceDays. A bare number as the 4th
   * argument keeps the old grace-days call shape working.
   */
  public static async reconcileSourceJobs(
    companyId: string,
    sourceType: string,
    seenJobIds: string[],
    options: number | { jobSourceId?: string | null; mode?: 'prompt' | 'grace'; graceDays?: number } = {}
  ): Promise<{ activeCount: number; expiredCount: number; previousActiveCount: number }> {
    const opts = typeof options === 'number' ? { mode: 'grace' as const, graceDays: options } : options;
    const mode = opts.mode ?? 'prompt';
    const graceDays = opts.graceDays ?? env.JOB_EXPIRY_GRACE_DAYS;

    const scopeWhere: Prisma.JobWhereInput = {
      companyId,
      sourceType: sourceType.toUpperCase(),
      status: JobStatus.ACTIVE,
      createdVia: 'INGESTED',
      ...(opts.jobSourceId
        ? { OR: [{ jobSourceId: opts.jobSourceId }, { jobSourceId: null }] }
        : {})
    };

    const activeJobs = await prisma.job.findMany({
      where: scopeWhere,
      select: {
        id: true,
        externalJobId: true,
        lastSeenAt: true
      }
    });

    const seenSet = new Set(seenJobIds);
    const cutoffDate = new Date(Date.now() - graceDays * 24 * 60 * 60 * 1000);
    const missingIds = activeJobs
      .filter(job => !seenSet.has(job.id))
      .filter(job => mode === 'prompt' || job.lastSeenAt < cutoffDate)
      .map(job => job.id);
    const checkedIds = activeJobs.filter(job => !seenSet.has(job.id)).map(job => job.id);

    if (checkedIds.length > 0) {
      await prisma.job.updateMany({
        where: { id: { in: checkedIds } },
        data: { lastCheckedAt: new Date() }
      });
    }
    let expiredCount = 0;
    if (missingIds.length > 0) {
      const result = await prisma.job.updateMany({
        where: { id: { in: missingIds }, status: JobStatus.ACTIVE },
        data: { status: JobStatus.EXPIRED }
      });
      expiredCount = result.count;
    }

    const currentActiveCount = await prisma.job.count({ where: scopeWhere });

    return { activeCount: currentActiveCount, expiredCount, previousActiveCount: activeJobs.length };
  }

  /** ACTIVE ingested jobs in a source scope (reconciliation sanity input). */
  public static async countActiveIngestedJobs(
    companyId: string,
    sourceType: string,
    jobSourceId?: string | null
  ): Promise<number> {
    return prisma.job.count({
      where: {
        companyId,
        sourceType: sourceType.toUpperCase(),
        status: JobStatus.ACTIVE,
        createdVia: 'INGESTED',
        ...(jobSourceId ? { OR: [{ jobSourceId }, { jobSourceId: null }] } : {})
      }
    });
  }
}
