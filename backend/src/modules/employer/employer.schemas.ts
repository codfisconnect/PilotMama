import { z } from 'zod';
import { EmployerRole, EmployerJobStatus, EmployerApplicationStage, EmploymentType, RemoteType } from '@prisma/client';

export const createOrganizationSchema = z.object({
  name: z.string().min(2).max(100),
  domain: z.string().min(3).max(100).optional(),
  website: z.string().url().optional(),
  industry: z.string().max(100).optional(),
  description: z.string().max(2000).optional(),
  headquarters: z.string().max(100).optional(),
  logoUrl: z.string().url().optional()
});

// Base job fields WITHOUT defaults. Audit fix A: the update schema must
// not carry create-time defaults — zod .partial() keeps .default(), so a
// partial edit used to overwrite requirements/skills/screeningQuestions
// with [] and remoteType/employmentType/salaryCurrency with defaults.
// Salary/experience accept explicit null so an edit can clear them.
const employerJobFields = {
  title: z.string().min(3).max(150),
  description: z.string().min(20).max(10000),
  requirements: z.array(z.string()),
  responsibilities: z.array(z.string()),
  preferredQualifications: z.array(z.string()),
  location: z.string().max(100).nullable().optional(),
  country: z.string().max(100).nullable().optional(),
  city: z.string().max(100).nullable().optional(),
  department: z.string().max(100).nullable().optional(),
  category: z.string().max(100).nullable().optional(),
  roleCategory: z.string().max(100).nullable().optional(),
  openingsCount: z.number().int().min(1).max(10000).optional(),
  openings: z.number().int().min(1).max(10000).optional(),
  remoteType: z.nativeEnum(RemoteType),
  employmentType: z.nativeEnum(EmploymentType),
  salaryMin: z.number().positive().nullable().optional(),
  salaryMax: z.number().positive().nullable().optional(),
  salaryCurrency: z.string().length(3).nullable().optional(),
  experienceMin: z.number().nonnegative().nullable().optional(),
  experienceMax: z.number().nonnegative().nullable().optional(),
  skills: z.array(z.string()),
  screeningQuestions: z.array(z.string().max(300)).max(10)
};

export const createEmployerJobObjectSchema = z.object({
  ...employerJobFields,
  requirements: employerJobFields.requirements.default([]),
  responsibilities: employerJobFields.responsibilities.default([]),
  preferredQualifications: employerJobFields.preferredQualifications.default([]),
  openings: employerJobFields.openings.default(1),
  remoteType: employerJobFields.remoteType.default(RemoteType.UNKNOWN),
  employmentType: employerJobFields.employmentType.default(EmploymentType.FULL_TIME),
  salaryCurrency: z.string().length(3).nullable().optional().default('USD'),
  skills: employerJobFields.skills.default([]),
  screeningQuestions: employerJobFields.screeningQuestions.default([])
});
export const createEmployerJobSchema = createEmployerJobObjectSchema.transform((v:any)=>({ ...v, category: v.category ?? v.roleCategory, openings: v.openings ?? v.openingsCount ?? 1 }));

// Partial update: every field optional, NO defaults — absent fields stay
// absent so the repository leaves stored values untouched.
export const updateEmployerJobSchema = z.object(employerJobFields).partial().transform((v:any)=>{ const o:any={...v}; const c=v.category ?? v.roleCategory; const op=v.openings ?? v.openingsCount; if(c!==undefined)o.category=c; else delete o.category; if(op!==undefined)o.openings=op; else delete o.openings; return o; });

export const updateApplicationStageSchema = z.object({
  stage: z.nativeEnum(EmployerApplicationStage),
  rating: z.number().min(1).max(5).optional(),
  notes: z.string().max(2000).optional()
});

export const addApplicationNoteSchema = z.object({
  notes: z.string().min(1).max(2000),
  rating: z.number().min(1).max(5).optional()
});

export const connectCareersUrlSchema = z.object({
  careersUrl: z.string().url('A valid careers URL is required')
});

export const searchCandidatesSchema = z.object({
  query: z.string().optional(),
  skills: z.string().optional(),
  location: z.string().optional(),
  page: z.coerce.number().min(1).default(1),
  limit: z.coerce.number().min(1).max(50).default(20)
});

export const inviteMemberSchema = z.object({
  email: z.string().email(),
  role: z.nativeEnum(EmployerRole).default(EmployerRole.RECRUITER),
  title: z.string().max(100).optional()
});

export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;
export type CreateEmployerJobInput = z.input<typeof createEmployerJobSchema>;
export type UpdateEmployerJobInput = z.input<typeof updateEmployerJobSchema>;
export type UpdateApplicationStageInput = z.infer<typeof updateApplicationStageSchema>;
export type AddApplicationNoteInput = z.infer<typeof addApplicationNoteSchema>;
export type ConnectCareersUrlInput = z.infer<typeof connectCareersUrlSchema>;
export type SearchCandidatesInput = z.infer<typeof searchCandidatesSchema>;
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

