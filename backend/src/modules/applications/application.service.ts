import { ApplicationRepository } from './application.repository.js';
import { ApplicationStatusService } from './application-status.service.js';
import { CandidateProfileRepository } from '../../repositories/candidateProfile.repository.js';
import { JobRepositoryV1 } from '../../repositories/job.repository.js';
import { JobAvailabilityService } from '../../services/jobAvailability.service.js';
import { EmailService } from '../../services/email/email.service.js';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { prisma } from '../../database/prisma.js';
import {
  NotFoundError,
  ForbiddenError,
  ConflictError,
  BadRequestError
} from '../../utils/errors.js';
import { ApplicationStatus, ApplicationType, Prisma } from '@prisma/client';
import { deriveApplicationType, externalApplyUrl } from '../../utils/applicationType.js';
import { isCandidateVisibleJob } from '../../repositories/job.repository.js';
import { NotificationService } from '../../services/notification.service.js';
import { ResumeService } from '../../services/resume.service.js';
import { ResumeRepository } from '../../repositories/resume.repository.js';
import { AppError } from '../../utils/errors.js';
import type {
  CreateApplicationDTO,
  UpdateApplicationDTO,
  UpdateStatusDTO,
  CreateNoteDTO,
  CreateReminderDTO,
  TrackExternalDTO,
  ApplyInternalDTO,
  ApplicationFilterQuery,
  ApplicationStatsResponse
} from './application.types.js';

export interface ResumeForApply {
  id: string;
  isMaster?: boolean | null;
  status?: string | null;
  uploadedAt?: Date | string | null;
  versions?: Array<{ id: string; versionNumber?: number | null }> | null;
}

/**
 * Audit fix A (pure, unit-tested): choose which resume an internal
 * application attaches when the candidate did not pick a version.
 * Prefers the master (preferred) resume, else the most recently uploaded
 * active one; returns its latest version id when one exists.
 */
export function pickResumeForInternalApply(
  resumes: ResumeForApply[] | null | undefined
): { resumeId: string; latestVersionId: string | null } | null {
  const active = (resumes || []).filter(r => r && r.id && r.status !== 'ARCHIVED');
  if (active.length === 0) return null;
  const byUploadedDesc = [...active].sort((a, b) => {
    const at = a.uploadedAt ? new Date(a.uploadedAt).getTime() : 0;
    const bt = b.uploadedAt ? new Date(b.uploadedAt).getTime() : 0;
    return bt - at;
  });
  const resume = byUploadedDesc.find(r => r.isMaster) || byUploadedDesc[0];
  const versions = [...(resume.versions || [])].sort(
    (a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)
  );
  return { resumeId: resume.id, latestVersionId: versions[0]?.id || null };
}

export class ApplicationService {
  private static async getCandidateProfileId(userId: string): Promise<string> {
    const profile = await CandidateProfileRepository.findByUserId(userId);
    if (!profile) {
      throw new NotFoundError('Candidate profile not found for authenticated user');
    }
    return profile.id;
  }

  /**
   * Verify candidate ownership of an application
   */
  private static async verifyApplicationOwnership(id: string, candidateProfileId: string) {
    const application = await ApplicationRepository.findById(id, candidateProfileId);
    if (!application) {
      // Check if application exists for another candidate to return 403 or 404
      const existing = await prisma.application.findUnique({ where: { id } });
      if (existing) {
        throw new ForbiddenError('Access denied: You do not own this application');
      }
      throw new NotFoundError(`Application not found with ID '${id}'`);
    }
    return application;
  }

  /**
   * Verify candidate ownership of a resume version
   */
  private static async verifyResumeVersionOwnership(resumeVersionId: string, candidateProfileId: string) {
    const version = await prisma.resumeVersion.findUnique({
      where: { id: resumeVersionId },
      include: { resume: true }
    });

    if (!version) {
      throw new NotFoundError(`ResumeVersion not found with ID '${resumeVersionId}'`);
    }

    if (version.resume.candidateProfileId !== candidateProfileId) {
      throw new ForbiddenError('Access denied: You cannot attach a resume version belonging to another candidate');
    }

    return version;
  }

  /**
   * Audit fix A: resolve the resume version for an internal application.
   * Explicit choice wins (ownership-checked); then a version already on
   * the existing application record; then the master resume's latest
   * version, auto-creating a version snapshot when the candidate has a
   * resume but never made a version (the old apply loop). Returns null
   * only when the candidate truly has no resume — callers keep the
   * mandatory-resume error for that case.
   */
  private static async resolveResumeVersionId(
    userId: string,
    candidateProfileId: string,
    providedVersionId?: string | null,
    existingVersionId?: string | null,
    providedResumeId?: string | null
  ): Promise<string | null> {
    if (providedVersionId && String(providedVersionId).trim()) {
      await this.verifyResumeVersionOwnership(providedVersionId, candidateProfileId);
      return providedVersionId;
    }
    if (existingVersionId) return existingVersionId;

    const resumes = await ResumeRepository.findByCandidateId(candidateProfileId);
    const scoped = providedResumeId ? (resumes as any[]).filter(r=>r.id===providedResumeId) : resumes;
    if (providedResumeId && scoped.length===0) throw new ForbiddenError('Access denied: You cannot attach a resume belonging to another candidate');
    const picked = pickResumeForInternalApply(scoped as ResumeForApply[]);
    if (!picked) return null;
    if (picked.latestVersionId) return picked.latestVersionId;

    const created = await ResumeService.createVersion(userId, picked.resumeId);
    return created.id;
  }

  public static async listApplications(userId: string, query: ApplicationFilterQuery) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    return ApplicationRepository.list(candidateProfileId, query);
  }

  public static async getApplicationById(userId: string, id: string) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    return this.verifyApplicationOwnership(id, candidateProfileId);
  }

  public static async createApplication(userId: string, dto: CreateApplicationDTO) {
    const candidateProfileId = await this.getCandidateProfileId(userId);

    // 1. Verify Job existence
    const job = await JobRepositoryV1.findById(dto.jobId);
    if (!job) {
      throw new NotFoundError(`Job not found with ID '${dto.jobId}'`);
    }

    // Availability Check: Live verify availability and block application if job is closed
    const availability = await JobAvailabilityService.verifyJobAvailability(job.id, true);
    if (availability.status === 'CLOSED') {
      throw new BadRequestError('This job is no longer accepting applications. The employer has closed this opportunity.', {
        reason: availability.evidence,
        availabilityStatus: 'CLOSED'
      });
    }

    // 2. Duplicate Protection: Candidate cannot have multiple applications for same job
    const existing = await ApplicationRepository.findByCandidateAndJob(candidateProfileId, dto.jobId);
    if (existing) {
      throw new ConflictError('An application already exists for this job and candidate');
    }

    // 3. Mandatory Resume Enforcement for Internal Direct Apply.
    // Audit fix A: when no version was picked, auto-select the master
    // resume's latest version (auto-creating one if needed) instead of
    // blocking a candidate who already uploaded a resume. The mandatory
    // error remains only when the candidate has no resume at all.
    const isInternalJob = Boolean(job.organizationId);
    const targetStatus = dto.status || 'SAVED';
    let resumeVersionId = dto.resumeVersionId;
    if (isInternalJob && targetStatus === 'APPLIED') {
      const resolved = await this.resolveResumeVersionId(userId, candidateProfileId, dto.resumeVersionId, null, dto.resumeId);
      if (!resolved) {
        throw new BadRequestError('A valid resume is required to submit an internal application.');
      }
      resumeVersionId = resolved;
    } else if (dto.resumeVersionId) {
      await this.verifyResumeVersionOwnership(dto.resumeVersionId, candidateProfileId);
    }

    // 4. Default externalUrl to job's applicationUrl if not provided
    const payload: CreateApplicationDTO = {
      ...dto,
      resumeVersionId,
      customAnswers: dto.customAnswers ?? dto.screeningAnswers,
      applicationType: deriveApplicationType(job as any),
      externalUrl: dto.externalUrl || job.applicationUrl || undefined
    };

    const created = await ApplicationRepository.create(candidateProfileId, payload);

    // 5. Non-blocking confirmation & employer notification emails for internal Direct Apply
    if (job.organizationId && created.status === 'APPLIED') {
      this.sendInternalApplicationEmails(created, job, candidateProfileId).catch(err => {
        logger.error(`[ApplicationService] Non-blocking application email error: ${err?.message || err}`);
      });
    }

    return created;
  }

  private static async sendInternalApplicationEmails(application: any, job: any, candidateProfileId: string): Promise<void> {
    const appBaseUrl = env.APP_BASE_URL || 'https://pilotmama.in';
    const candidate = await prisma.candidateProfile.findUnique({
      where: { id: candidateProfileId },
      include: { user: { select: { email: true } } }
    });
    const candidateEmail = candidate?.email || candidate?.user?.email;
    const candidateName = candidate?.fullName || 'Candidate';
    const companyName = job.company?.name || job.sourceName || 'PilotMama Employer';
    const submittedDate = new Date(application.appliedAt || application.createdAt).toLocaleDateString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });

    if (candidateEmail) {
      await EmailService.getProvider().sendEmail({
        to: candidateEmail,
        subject: `Your application has been submitted successfully – ${job.title}`,
        text: `Hi ${candidateName},\n\nYour application for ${job.title} at ${companyName} has been submitted.\nReference: ${application.id}\nDate: ${submittedDate}\nStatus: SUBMITTED\n\nTrack your application: ${appBaseUrl}/applications`,
        html: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:10px;">
          <h2 style="color:#4f46e5;margin-top:0;">PilotMama</h2>
          <p>Hi ${candidateName},</p>
          <p>Your application for <strong>${job.title}</strong> at <strong>${companyName}</strong> has been submitted successfully.</p>
          <p><strong>Reference:</strong> ${application.id}<br/><strong>Date:</strong> ${submittedDate}<br/><strong>Status:</strong> SUBMITTED</p>
          <p><a href="${appBaseUrl}/applications" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">View My Applications</a></p>
        </div>`
      });
    }

    if (job.organizationId) {
      const member = await prisma.employerMember.findFirst({
        where: {
          organizationId: job.organizationId,
          user: { isActive: true, emailVerified: true }
        },
        include: {
          user: { select: { email: true } },
          organization: { select: { name: true } }
        }
      });
      const employerEmail = member?.user?.email;
      const orgName = member?.organization?.name || companyName;
      if (employerEmail) {
        await EmailService.getProvider().sendEmail({
          to: employerEmail,
          subject: `New Application Received – ${job.title}`,
          text: `Hello ${orgName},\n\nYou have received a new application for ${job.title}.\nCandidate: ${candidateName}\nLocation: ${candidate?.location || 'Not specified'}\nReference: ${application.id}\n\nReview in PilotMama: ${appBaseUrl}/employer`,
          html: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:10px;">
            <h2 style="color:#4f46e5;margin-top:0;">PilotMama Employer Portal</h2>
            <p>Hello ${orgName},</p>
            <p>You have received a new application for <strong>${job.title}</strong>.</p>
            <p><strong>Candidate:</strong> ${candidateName}<br/><strong>Location:</strong> ${candidate?.location || 'Not specified'}<br/><strong>Reference:</strong> ${application.id}</p>
            <p><a href="${appBaseUrl}/employer" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">Review Application</a></p>
          </div>`
        });
      }
    }
  }

  public static async updateApplication(userId: string, id: string, dto: UpdateApplicationDTO) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    await this.verifyApplicationOwnership(id, candidateProfileId);

    if (dto.resumeVersionId) {
      await this.verifyResumeVersionOwnership(dto.resumeVersionId, candidateProfileId);
    }

    return ApplicationRepository.update(id, candidateProfileId, dto);
  }

  public static async deleteApplication(userId: string, id: string) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    await this.verifyApplicationOwnership(id, candidateProfileId);

    await ApplicationRepository.delete(id, candidateProfileId);
    return { success: true, message: 'Application deleted successfully' };
  }

  public static async updateStatus(userId: string, id: string, dto: UpdateStatusDTO) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    const application = await this.verifyApplicationOwnership(id, candidateProfileId);

    // Validate status transition rule
    ApplicationStatusService.validateTransition(application.status, dto.status);

    return ApplicationRepository.addStatusHistory(
      id,
      application.status,
      dto.status,
      dto.reason,
      { userId, role: 'CANDIDATE' }
    );
  }

  public static async getStatusHistory(userId: string, id: string) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    await this.verifyApplicationOwnership(id, candidateProfileId);

    return ApplicationRepository.getStatusHistory(id);
  }

  // Notes
  public static async getNotes(userId: string, applicationId: string) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    await this.verifyApplicationOwnership(applicationId, candidateProfileId);

    return ApplicationRepository.getNotes(applicationId);
  }

  public static async addNote(userId: string, applicationId: string, dto: CreateNoteDTO) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    await this.verifyApplicationOwnership(applicationId, candidateProfileId);

    return ApplicationRepository.addNote(applicationId, dto.content.trim());
  }

  public static async deleteNote(userId: string, applicationId: string, noteId: string) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    await this.verifyApplicationOwnership(applicationId, candidateProfileId);

    const note = await prisma.applicationNote.findUnique({ where: { id: noteId } });
    if (!note || note.applicationId !== applicationId) {
      throw new NotFoundError('Note not found for this application');
    }

    await ApplicationRepository.deleteNote(noteId, applicationId);
    return { success: true, message: 'Note deleted successfully' };
  }

  // Reminders
  public static async getReminders(userId: string, applicationId: string) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    await this.verifyApplicationOwnership(applicationId, candidateProfileId);

    return ApplicationRepository.getReminders(applicationId);
  }

  public static async addReminder(userId: string, applicationId: string, dto: CreateReminderDTO) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    await this.verifyApplicationOwnership(applicationId, candidateProfileId);

    return ApplicationRepository.addReminder(applicationId, dto.title.trim(), dto.dueDate);
  }

  public static async deleteReminder(userId: string, applicationId: string, reminderId: string) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    await this.verifyApplicationOwnership(applicationId, candidateProfileId);

    const reminder = await prisma.applicationReminder.findUnique({ where: { id: reminderId } });
    if (!reminder || reminder.applicationId !== applicationId) {
      throw new NotFoundError('Reminder not found for this application');
    }

    await ApplicationRepository.deleteReminder(reminderId, applicationId);
    return { success: true, message: 'Reminder deleted successfully' };
  }


  /**
   * Source 1 (external career-link jobs): record viewed/clicked and the
   * candidate's self-reported "I applied" in the Prisma v1 tracker.
   * Never downgrades an application that already progressed further.
   */
  public static async trackExternal(userId: string, dto: TrackExternalDTO) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    const job = await JobRepositoryV1.findById(dto.jobId);
    if (!job || !isCandidateVisibleJob(job as any)) {
      throw new NotFoundError(`Job not found with ID '${dto.jobId}'`);
    }
    if (deriveApplicationType(job as any) !== ApplicationType.EXTERNAL) {
      throw new BadRequestError('This is an internal Pilot Mama job — apply in-app instead of external tracking.');
    }
    const url = externalApplyUrl(job as any);
    if (dto.resumeVersionId) {
      await this.verifyResumeVersionOwnership(dto.resumeVersionId, candidateProfileId);
    }

    if (dto.action === 'REQUEST_EMAIL') {
      if (!url) {
        throw new BadRequestError('No external application link is available for this job.');
      }
      const profile = await prisma.candidateProfile.findUnique({
        where: { id: candidateProfileId },
        select: { email: true }
      });
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
      const to = profile?.email || user?.email;
      if (!to) throw new BadRequestError('No email address on your profile to send the job link to.');
      const result = await EmailService.sendJobLinkEmail(to, {
        title: job.title,
        companyName: (job as any).company?.name || 'Employer',
        url
      });
      if (!result.success) {
        // Honest failure: never claim the email was sent when it was not.
        throw new AppError(
          'Email is not configured on the server yet, so we could not send the job link. Please use the company website link instead.',
          503,
          'EMAIL_NOT_CONFIGURED'
        );
      }
      return { emailSent: true, to, externalUrl: url };
    }

    const now = new Date();
    const existing = await ApplicationRepository.findByCandidateAndJob(candidateProfileId, dto.jobId);

    const rank: Record<string, number> = {
      VIEWED: 1, SAVED: 2, READY_TO_APPLY: 3, APPLIED: 4, SHORTLISTED: 5,
      ASSESSMENT: 6, HR_SCREEN: 6, TECHNICAL: 6, FINAL_ROUND: 7, OFFER: 8, HIRED: 9,
      REJECTED: 10, WITHDRAWN: 10
    };

    let targetStatus: ApplicationStatus | null = null;
    if (dto.action === 'VIEWED' || dto.action === 'CLICKED_LINK') targetStatus = ApplicationStatus.VIEWED;
    if (dto.action === 'APPLY_LATER') targetStatus = ApplicationStatus.SAVED;
    if (dto.action === 'CONFIRMED_APPLIED') targetStatus = ApplicationStatus.APPLIED;

    const timestamps: Record<string, Date> = {};
    if (dto.action === 'VIEWED' || dto.action === 'CLICKED_LINK') {
      timestamps.viewedAt = now;
      if (dto.action === 'CLICKED_LINK') timestamps.externalClickedAt = now;
    }
    if (dto.action === 'CONFIRMED_APPLIED') timestamps.selfReportedAppliedAt = now;

    if (!existing) {
      const status = targetStatus || ApplicationStatus.VIEWED;
      return prisma.$transaction(async tx => {
        const application = await tx.application.create({
          data: {
            candidateProfileId,
            jobId: dto.jobId,
            resumeVersionId: dto.resumeVersionId || null,
            status,
            applicationType: ApplicationType.EXTERNAL,
            externalUrl: url,
            appliedAt: status === ApplicationStatus.APPLIED ? now : null,
            ...timestamps
          },
          include: { job: { include: { company: true } }, resumeVersion: true }
        });
        await tx.applicationStatusHistory.create({
          data: {
            applicationId: application.id,
            previousStatus: null,
            newStatus: status,
            reason: `External tracking: ${dto.action}`,
            actorUserId: userId,
            actorRole: 'CANDIDATE'
          }
        });
        return application;
      });
    }

    // Existing: update timestamps always; move status only forward.
    const shouldMove = targetStatus !== null && rank[targetStatus] > (rank[existing.status] ?? 0)
      && existing.status !== ApplicationStatus.REJECTED && existing.status !== ApplicationStatus.WITHDRAWN;
    const newStatus = shouldMove ? targetStatus! : existing.status;

    return prisma.$transaction(async tx => {
      const updated = await tx.application.update({
        where: { id: existing.id },
        data: {
          status: newStatus,
          applicationType: ApplicationType.EXTERNAL,
          externalUrl: url || existing.externalUrl,
          ...(newStatus === ApplicationStatus.APPLIED && !existing.appliedAt ? { appliedAt: now } : {}),
          ...timestamps
        },
        include: { job: { include: { company: true } }, resumeVersion: true }
      });
      if (shouldMove) {
        await tx.applicationStatusHistory.create({
          data: {
            applicationId: existing.id,
            previousStatus: existing.status,
            newStatus,
            reason: `External tracking: ${dto.action}`,
            actorUserId: userId,
            actorRole: 'CANDIDATE'
          }
        });
      }
      return updated;
    });
  }

  /**
   * Sources 2/3 (employer-direct and staff-on-behalf jobs): apply in-app.
   * Creates/upgrades a Prisma Application(APPLIED) visible immediately in
   * the employer pipeline. Duplicate applied-or-beyond -> 409, no downgrade.
   */
  public static async applyInternal(userId: string, dto: ApplyInternalDTO) {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    const job = await JobRepositoryV1.findById(dto.jobId);
    if (!job || !isCandidateVisibleJob(job as any)) {
      throw new NotFoundError(`Job not found with ID '${dto.jobId}'`);
    }
    if (deriveApplicationType(job as any) !== ApplicationType.INTERNAL) {
      throw new BadRequestError('This job is applied for on the company website — use the external apply flow.');
    }
    const availability = await JobAvailabilityService.verifyJobAvailability(job.id, true);
    if (availability.status === 'CLOSED') {
      throw new BadRequestError('This job is no longer accepting applications.', {
        reason: availability.evidence,
        availabilityStatus: 'CLOSED'
      });
    }
    const existing = await ApplicationRepository.findByCandidateAndJob(candidateProfileId, dto.jobId);
    // Mandatory resume for internal applications (main live behavior), with
    // audit fix A auto-resolution: explicit version > version already on a
    // saved/viewed record > master resume's latest version (auto-created
    // when the resume has no version yet). Error only with no resume at all.
    const resumeVersionId = await this.resolveResumeVersionId(
      userId,
      candidateProfileId,
      dto.resumeVersionId,
      existing?.resumeVersionId,
      dto.resumeId
    );
    if (!resumeVersionId) {
      throw new BadRequestError('A valid resume is required to submit an internal application.');
    }
    // Screening answers arrive as customAnswers (stored) or screeningAnswers
    // (employer UI name); accept both, store in customAnswers.
    const customAnswers = dto.customAnswers ?? dto.screeningAnswers;
    const now = new Date();

    if (existing) {
      const upgradeable: ApplicationStatus[] = [
        ApplicationStatus.VIEWED,
        ApplicationStatus.SAVED,
        ApplicationStatus.READY_TO_APPLY
      ];
      if (!upgradeable.includes(existing.status)) {
        throw new ConflictError(
          existing.status === ApplicationStatus.APPLIED
            ? 'You have already applied to this job'
            : `An application already exists for this job with status ${existing.status}`
        );
      }
      return prisma.$transaction(async tx => {
        const updated = await tx.application.update({
          where: { id: existing.id },
          data: {
            status: ApplicationStatus.APPLIED,
            applicationType: ApplicationType.INTERNAL,
            appliedAt: now,
            resumeVersionId,
            customAnswers: customAnswers ? (customAnswers as Prisma.InputJsonValue) : existing.customAnswers ?? Prisma.JsonNull,
            notesSummary: dto.notesSummary ?? existing.notesSummary
          },
          include: { job: { include: { company: true } }, resumeVersion: true }
        });
        await tx.applicationStatusHistory.create({
          data: {
            applicationId: existing.id,
            previousStatus: existing.status,
            newStatus: ApplicationStatus.APPLIED,
            reason: 'Applied in-app (internal job)',
            actorUserId: userId,
            actorRole: 'CANDIDATE'
          }
        });
        return updated;
      });
    }

    return prisma.$transaction(async tx => {
      const application = await tx.application.create({
        data: {
          candidateProfileId,
          jobId: dto.jobId,
          resumeVersionId,
          status: ApplicationStatus.APPLIED,
          applicationType: ApplicationType.INTERNAL,
          appliedAt: now,
          notesSummary: dto.notesSummary || null,
          customAnswers: customAnswers ? (customAnswers as Prisma.InputJsonValue) : Prisma.JsonNull
        },
        include: { job: { include: { company: true } }, resumeVersion: true }
      });
      await tx.applicationStatusHistory.create({
        data: {
          applicationId: application.id,
          previousStatus: null,
          newStatus: ApplicationStatus.APPLIED,
          reason: 'Applied in-app (internal job)',
          actorUserId: userId,
          actorRole: 'CANDIDATE'
        }
      });
      return application;
    });
  }

  public static async listNotifications(userId: string) {
    return NotificationService.listForUser(userId);
  }

  public static async markNotificationRead(userId: string, notificationId: string) {
    const updated = await NotificationService.markRead(userId, notificationId);
    if (!updated) throw new NotFoundError('Notification not found');
    return updated;
  }

  // Analytics
  public static async getStats(userId: string): Promise<ApplicationStatsResponse> {
    const candidateProfileId = await this.getCandidateProfileId(userId);
    const counts = await ApplicationRepository.countByStatus(candidateProfileId);

    const map: Record<ApplicationStatus, number> = {
      [ApplicationStatus.VIEWED]: 0,
      [ApplicationStatus.SAVED]: 0,
      [ApplicationStatus.READY_TO_APPLY]: 0,
      [ApplicationStatus.APPLIED]: 0,
      [ApplicationStatus.SHORTLISTED]: 0,
      [ApplicationStatus.ASSESSMENT]: 0,
      [ApplicationStatus.HR_SCREEN]: 0,
      [ApplicationStatus.TECHNICAL]: 0,
      [ApplicationStatus.FINAL_ROUND]: 0,
      [ApplicationStatus.OFFER]: 0,
      [ApplicationStatus.HIRED]: 0,
      [ApplicationStatus.REJECTED]: 0,
      [ApplicationStatus.WITHDRAWN]: 0
    };

    let total = 0;
    for (const c of counts) {
      map[c.status] = c._count.status;
      total += c._count.status;
    }

    const interviewsTotal =
      map[ApplicationStatus.ASSESSMENT] +
      map[ApplicationStatus.HR_SCREEN] +
      map[ApplicationStatus.TECHNICAL] +
      map[ApplicationStatus.FINAL_ROUND];

    const active =
      map[ApplicationStatus.VIEWED] +
      map[ApplicationStatus.SAVED] +
      map[ApplicationStatus.READY_TO_APPLY] +
      map[ApplicationStatus.APPLIED] +
      interviewsTotal +
      map[ApplicationStatus.OFFER];

    // Response rate: percentage of non-saved/ready that reached applied or beyond
    const appliedAndBeyond = total - map[ApplicationStatus.VIEWED] - map[ApplicationStatus.SAVED] - map[ApplicationStatus.READY_TO_APPLY];
    const advancedPastApplied = interviewsTotal + map[ApplicationStatus.OFFER];

    const conversionRate = appliedAndBeyond > 0 ? Math.round((advancedPastApplied / appliedAndBeyond) * 100) : 0;
    const responseRate = appliedAndBeyond > 0 ? Math.round(((appliedAndBeyond - map[ApplicationStatus.APPLIED]) / appliedAndBeyond) * 100) : 0;

    return {
      total,
      active,
      viewed: map[ApplicationStatus.VIEWED],
      saved: map[ApplicationStatus.SAVED],
      readyToApply: map[ApplicationStatus.READY_TO_APPLY],
      applied: map[ApplicationStatus.APPLIED],
      assessment: map[ApplicationStatus.ASSESSMENT],
      hrScreen: map[ApplicationStatus.HR_SCREEN],
      technical: map[ApplicationStatus.TECHNICAL],
      finalRound: map[ApplicationStatus.FINAL_ROUND],
      interviewsTotal,
      offers: map[ApplicationStatus.OFFER],
      shortlisted: map[ApplicationStatus.SHORTLISTED],
      hired: map[ApplicationStatus.HIRED],
      rejected: map[ApplicationStatus.REJECTED],
      withdrawn: map[ApplicationStatus.WITHDRAWN],
      conversionRate,
      responseRate
    };
  }
}
