import { JobRepositoryV1, JobFilterParams, isCandidateVisibleJob } from '../repositories/job.repository.js';
import { CompanyRepository } from '../repositories/company.repository.js';
import { AppError } from '../utils/errors.js';
import { deriveApplicationType, externalApplyUrl } from '../utils/applicationType.js';
import { PublicGateService, isPublicJob } from './publicGate.service.js';
import { cleanCompanyName } from '../utils/companyNameDisplay.js';
import { jobPath, jobCanonicalUrl } from '../utils/jobSlug.js';
import { prisma } from '../database/prisma.js';
import { descriptionIsThin, isFresherJob, isInternshipJob } from './jobSearchRanking.js';
import { isChennaiAreaJob } from '../utils/chennaiArea.js';

export interface JobRequester { userId?: string; role?: string }

export class JobQueryService {
  /**
   * Search and filter canonical jobs
   */
  /**
   * Autocomplete suggestions across Skills, Roles, Locations, Companies
   */
  public static async getSuggestions(query: string, categories?: string[]) {
    return JobRepositoryV1.getSuggestions(query, categories);
  }

  public static async searchJobs(params: JobFilterParams) {
    return JobRepositoryV1.searchJobs(params);
  }

  /**
   * Get job by ID with sanitized details and company info
   */
  public static async getJobById(id: string, requester?: JobRequester | null) {
    const job = await JobRepositoryV1.findById(id);
    if (!job) {
      throw new AppError('Job not found', 404, 'NOT_FOUND');
    }
    // Admin and the owning employer/staff creator keep access to their
    // own postings (incl. draft/gated-out) so management and application
    // history never break; everyone else gets the public gate.
    let privileged = requester?.role === 'ADMIN' ||
      (!!requester?.userId && (job as any).createdById === requester.userId);
    if (!privileged && requester?.userId && (job as any).organizationId) {
      const member = await prisma.employerMember.findFirst({
        where: { userId: requester.userId, organizationId: (job as any).organizationId },
        select: { id: true }
      }).catch(() => null);
      privileged = !!member;
    }
    if (!privileged) {
      // Draft/paused/closed/expired jobs are not candidate-visible by ID.
      if (!isCandidateVisibleJob(job)) {
        throw new AppError('Job not found', 404, 'NOT_FOUND');
      }
      // Chennai gate: gated-out job detail is a public 404 (Google must
      // drop it; the row and any application history stay untouched).
      const gate = await PublicGateService.getSnapshot();
      if (!isPublicJob(gate, job)) {
        throw new AppError('Job not found', 404, 'NOT_FOUND');
      }
    }

    const thin = descriptionIsThin(job.title, job.description);
    const externalUrl = externalApplyUrl(job as any);
    // Similar Chennai-area jobs (same company / title keywords).
    // Best-effort: a similar-jobs failure must never break the detail.
    const similarJobs = await JobRepositoryV1.findSimilarChennaiJobs(
      { id: job.id, title: job.title, companyId: job.companyId },
      6
    ).catch(() => []);

    // Format safe response structure
    return {
      id: job.id,
      title: job.title,
      company: {
        id: job.company.id,
        name: cleanCompanyName(job.company.name),
        officialDomain: job.company.officialDomain,
        careersUrl: job.company.careersUrl,
        industry: job.company.industry,
        country: job.company.country,
        description: job.company.description,
        logoUrl: job.company.logoUrl
      },
      description: job.description,
      responsibilities: job.responsibilities,
      requirements: job.requirements,
      preferredQualifications: job.preferredQualifications,
      location: job.location,
      country: job.country,
      city: job.city,
      stateProvince: job.stateProvince,
      remoteType: job.remoteType,
      workMode: job.remoteType,
      employmentType: job.employmentType,
      jobType: job.employmentType,
      isChennaiArea: isChennaiAreaJob(job as any),
      isFresher: isFresherJob(job as any),
      isInternship: isInternshipJob(job as any),
      // Honest thin-description flag (audit: most ingested detail
      // pages were title-only). UI should point to the company page
      // for full details instead of showing an empty page as complete.
      descriptionIsThin: thin,
      fullDetailsOnCompanyPage: thin && !!externalUrl,
      similarJobs,
      salaryMin: job.salaryMin ? Number(job.salaryMin) : null,
      salaryMax: job.salaryMax ? Number(job.salaryMax) : null,
      salaryCurrency: job.salaryCurrency,
      experienceMin: job.experienceMin,
      experienceMax: job.experienceMax,
      education: job.education,
      postedAt: job.postedAt,
      sourcePublishedAt: (job as any).sourcePublishedAt,
      firstDiscoveredAt: (job as any).firstDiscoveredAt || job.firstSeenAt,
      sourceDateField: (job as any).sourceDateField,
      sourceDatePrecision: (job as any).sourceDatePrecision,
      sourceTimezone: (job as any).sourceTimezone,
      dateSourceType: (job as any).dateSourceType,
      rawPostingDate: (job as any).rawPostingDate,
      firstSeenAt: job.firstSeenAt,
      lastSeenAt: job.lastSeenAt,
      status: job.status,
      sourceType: job.sourceType,
      sourceName: job.sourceName,
      sourceUrl: job.sourceUrl,
      applicationUrl: job.applicationUrl || job.sourceUrl,
      applicationType: deriveApplicationType(job as any),
      externalApplyUrl: externalApplyUrl(job as any),
      url: jobPath(job as any),
      canonicalUrl: jobCanonicalUrl(job as any),
      organizationId: (job as any).organizationId ?? null,
      createdVia: (job as any).createdVia ?? 'INGESTED',
      screeningQuestions: Array.isArray((job as any).screeningQuestions) ? (job as any).screeningQuestions : [],
      skills: job.skills.map(s => ({
        id: s.skill.id,
        name: s.skill.name,
        category: s.skill.category,
        type: s.skillType
      }))
    };
  }

  /**
   * Get list of canonical companies
   */
  public static async getCompanies(limit = 100) {
    return CompanyRepository.getAllCompanies(limit);
  }

  public static async searchCompanies(params: { q?: string; page?: number; pageSize?: number; hasJobs?: boolean; sort?: string }) {
    return CompanyRepository.searchCompanies(params);
  }

  /**
   * Get company details with associated sources and jobs count
   */
  public static async getCompanyById(id: string, requester?: JobRequester | null) {
    const company = await CompanyRepository.getCompanyWithSources(id, requester);
    if (!company) {
      throw new AppError('Company not found', 404, 'NOT_FOUND');
    }
    return company;
  }
}
