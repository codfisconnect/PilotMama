import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickResumeForInternalApply } from '../modules/applications/application.service.js';
import {
  parseExperienceYears,
  buildCandidateProfileRegisterData
} from '../services/auth.service.js';
import { isEmployerVerifiedForPublish } from '../modules/employer/employer.service.js';
import {
  withScreeningAnswers,
  maskCandidateContact
} from '../modules/employer/employer.repository.js';
import {
  createEmployerJobSchema,
  updateEmployerJobSchema
} from '../modules/employer/employer.schemas.js';
import { buildApplyPacket } from '../services/applyPacket.service.js';
import { invalidatePublicGateCache } from '../services/publicGate.service.js';

// Audit fix A (2 Jan 2027): backend flow fixes. Pure unit tests — the
// DB-backed paths (auto-create version row, publish gate query, resume
// download) need a live database and are covered by manual/live checks.

test('internal apply: master resume latest version is auto-selected', () => {
  const picked = pickResumeForInternalApply([
    { id: 'r-new', isMaster: false, status: 'PARSED', uploadedAt: '2027-01-02', versions: [{ id: 'v9', versionNumber: 9 }] },
    {
      id: 'r-master', isMaster: true, status: 'PARSED', uploadedAt: '2027-01-01',
      versions: [{ id: 'v1', versionNumber: 1 }, { id: 'v3', versionNumber: 3 }, { id: 'v2', versionNumber: 2 }]
    }
  ]);
  assert.deepEqual(picked, { resumeId: 'r-master', latestVersionId: 'v3' });
});

test('internal apply: master resume without version signals auto-create', () => {
  const picked = pickResumeForInternalApply([
    { id: 'r-master', isMaster: true, status: 'PARSED', versions: [] }
  ]);
  assert.deepEqual(picked, { resumeId: 'r-master', latestVersionId: null });
});

test('internal apply: no master falls back to newest active resume; archived ignored', () => {
  const picked = pickResumeForInternalApply([
    { id: 'r-old', isMaster: false, status: 'PARSED', uploadedAt: '2026-12-01', versions: [] },
    { id: 'r-archived', isMaster: true, status: 'ARCHIVED', uploadedAt: '2027-01-02', versions: [{ id: 'vx', versionNumber: 5 }] },
    { id: 'r-new', isMaster: false, status: 'UPLOADED', uploadedAt: '2027-01-01', versions: [] }
  ]);
  assert.deepEqual(picked, { resumeId: 'r-new', latestVersionId: null });
});

test('internal apply: truly no resume returns null (mandatory error stays)', () => {
  assert.equal(pickResumeForInternalApply([]), null);
  assert.equal(pickResumeForInternalApply(null), null);
  assert.equal(pickResumeForInternalApply([{ id: 'r', status: 'ARCHIVED' }]), null);
});

test('register: experience parsing (fresher is a real 0, junk is undefined)', () => {
  assert.equal(parseExperienceYears(3), 3);
  assert.equal(parseExperienceYears(0), 0);
  assert.equal(parseExperienceYears('3'), 3);
  assert.equal(parseExperienceYears('3 years'), 3);
  assert.equal(parseExperienceYears('2.5 yrs'), 2.5);
  assert.equal(parseExperienceYears('Fresher'), 0);
  assert.equal(parseExperienceYears(''), undefined);
  assert.equal(parseExperienceYears('abc'), undefined);
  assert.equal(parseExperienceYears(undefined), undefined);
  assert.equal(parseExperienceYears(-1), undefined);
});

test('register: phone/location/designation/experience saved to profile data', () => {
  const profile = buildCandidateProfileRegisterData(
    {
      fullName: '  Test Candidate ',
      phone: ' 98765 43210 ',
      location: 'Chennai, India',
      designation: 'QA Engineer',
      experience: '4 years'
    },
    'candidate@example.com'
  );
  assert.deepEqual(profile, {
    fullName: 'Test Candidate',
    email: 'candidate@example.com',
    phone: '98765 43210',
    location: 'Chennai, India',
    headline: 'QA Engineer',
    totalExperienceYears: 4
  });
});

test('register: blank fields omitted so update never wipes existing data', () => {
  const profile = buildCandidateProfileRegisterData(
    { fullName: '', phone: ' ', location: undefined, designation: '', experience: '' },
    'candidate@example.com',
    'Existing Name'
  );
  assert.deepEqual(profile, { fullName: 'Existing Name', email: 'candidate@example.com' });
});

test('employer gate: unverified blocked, verified/admin/org-verified allowed', () => {
  assert.equal(isEmployerVerifiedForPublish({ emailVerified: false, role: 'EMPLOYER' }), false);
  assert.equal(isEmployerVerifiedForPublish({}), false);
  assert.equal(isEmployerVerifiedForPublish({ emailVerified: true, role: 'EMPLOYER' }), true);
  assert.equal(isEmployerVerifiedForPublish({ emailVerified: false, role: 'ADMIN' }), true);
  assert.equal(
    isEmployerVerifiedForPublish({ emailVerified: false, orgVerificationStatus: 'VERIFIED' }),
    true
  );
  assert.equal(
    isEmployerVerifiedForPublish({ emailVerified: false, employerProfileVerified: true }),
    true
  );
  assert.equal(
    isEmployerVerifiedForPublish({ emailVerified: false, orgVerificationStatus: 'PENDING' }),
    false
  );
});

test('applicants API: screeningAnswers aliases customAnswers, both present', () => {
  const answers = { 'Why this role?': 'Chennai based' };
  const withAnswers = withScreeningAnswers({ id: 'a1', customAnswers: answers });
  assert.deepEqual(withAnswers.customAnswers, answers);
  assert.deepEqual(withAnswers.screeningAnswers, answers);
  const without = withScreeningAnswers({ id: 'a2', customAnswers: null });
  assert.equal(without.screeningAnswers, null);
});

test('candidate search privacy: contact hidden unless applied to the org', () => {
  const candidate = {
    id: 'c1', fullName: 'Test', headline: 'QA', location: 'Chennai',
    email: 'c@example.com', phone: '9876543210'
  };
  const masked = maskCandidateContact(candidate, false);
  assert.equal(masked.email, null);
  assert.equal(masked.phone, null);
  assert.equal(masked.contactVisible, false);
  assert.equal(masked.fullName, 'Test');
  assert.equal(masked.headline, 'QA');

  const visible = maskCandidateContact(candidate, true);
  assert.equal(visible.email, 'c@example.com');
  assert.equal(visible.phone, '9876543210');
  assert.equal(visible.contactVisible, true);
});

test('employer job create: department/category/openings accepted, openings defaults 1', () => {
  const parsed = createEmployerJobSchema.parse({
    title: 'QA Engineer',
    description: 'Test web applications end to end with automation.',
    department: 'Engineering',
    category: 'Quality Assurance',
    openings: 3
  });
  assert.equal(parsed.department, 'Engineering');
  assert.equal(parsed.category, 'Quality Assurance');
  assert.equal(parsed.openings, 3);

  const minimal = createEmployerJobSchema.parse({
    title: 'QA Engineer',
    description: 'Test web applications end to end with automation.'
  });
  assert.equal(minimal.openings, 1);
});

test('employer job update: partial edit injects NO defaults (salary/work-mode safe)', () => {
  const parsed = updateEmployerJobSchema.parse({ title: 'Senior QA Engineer' });
  assert.deepEqual(parsed, { title: 'Senior QA Engineer' });
  // The old .partial()-with-defaults bug would have added these keys:
  for (const key of ['requirements', 'skills', 'screeningQuestions', 'remoteType', 'employmentType', 'salaryCurrency', 'openings']) {
    assert.equal(key in parsed, false, `${key} must stay absent on partial update`);
  }
});

test('employer job update: salary/experience/work-mode/dept round-trip, null clears', () => {
  const parsed = updateEmployerJobSchema.parse({
    salaryMin: 600000,
    salaryMax: 900000,
    salaryCurrency: 'INR',
    experienceMin: 2,
    experienceMax: 5,
    remoteType: 'HYBRID',
    department: 'Engineering',
    category: 'QA',
    openings: 2
  });
  assert.equal(parsed.salaryMin, 600000);
  assert.equal(parsed.experienceMax, 5);
  assert.equal(parsed.remoteType, 'HYBRID');
  assert.equal(parsed.openings, 2);

  const cleared = updateEmployerJobSchema.parse({ salaryMin: null, experienceMin: null });
  assert.equal(cleared.salaryMin, null);
  assert.equal(cleared.experienceMin, null);
});

test('apply packet: registered experience used until resume history exists', () => {
  const packet = buildApplyPacket({
    fullName: 'Test Candidate',
    email: 'c@example.com',
    phone: '9876543210',
    headline: 'QA Engineer',
    totalExperienceYears: 4,
    experiences: [],
    skills: [],
    resumes: []
  });
  assert.equal(packet.yearsExperience, '4');
  assert.equal(packet.headline, 'QA Engineer');
  assert.equal(packet.phone, '9876543210');
});

test('public gate cache invalidation is exported and callable', () => {
  assert.equal(typeof invalidatePublicGateCache, 'function');
  invalidatePublicGateCache();
});
