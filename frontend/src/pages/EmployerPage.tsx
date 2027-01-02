import React, { useEffect, useState } from 'react';
import { apiClient } from '../api/client';
import type {
  EmployerOrganization,
  EmployerMember,
  EmployerDashboardMetrics,
  EmployerJob,
  EmployerApplicant
} from '../types/employer';
import { EMPLOYER_STAGE_OPTIONS } from '../types/employer';
import {
  Briefcase,
  Users,
  CheckCircle,
  Clock,
  PlusCircle,
  Building,
  AlertCircle,
  Globe,
  Search,
  UserCheck,
  Send,
  ShieldCheck
} from 'lucide-react';
import './EmployerPage.css';
import { LocationInput } from '../components/common/LocationInput';
import { Spinner } from '../components/common/Spinner';

interface EmployerPageProps {
  onNavigate?: (tab: string, id?: string) => void;
  activeSection?: string;
  onSelectSection?: (section: string) => void;
}

export const EmployerPage: React.FC<EmployerPageProps> = ({ activeSection, onSelectSection }) => {
  const [internalTab, setInternalTab] = useState<'jobs' | 'careers' | 'candidates' | 'team'>((activeSection as any) || 'jobs');
  useEffect(() => {
    if (activeSection) {
      setInternalTab(activeSection as any);
    }
  }, [activeSection]);
  const activeTab = internalTab;
  const setActiveTab = (tab: 'jobs' | 'careers' | 'candidates' | 'team') => {
    if (onSelectSection) onSelectSection(tab);
    setInternalTab(tab);
  };

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [org, setOrg] = useState<EmployerOrganization | null>(null);
  const [member, setMember] = useState<EmployerMember | null>(null);
  const [metrics, setMetrics] = useState<EmployerDashboardMetrics | null>(null);
  const [jobs, setJobs] = useState<EmployerJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [applicants, setApplicants] = useState<any[]>([]);

  // Careers URL Connection State
  const [careersUrlInput, setCareersUrlInput] = useState<string>('');
  const [connectingCareers, setConnectingCareers] = useState<boolean>(false);
  const [careersConnectionResult, setCareersConnectionResult] = useState<any | null>(null);

  // Candidate Search State
  const [candidateSearchQuery, setCandidateSearchQuery] = useState<string>('');
  const [candidateSkillFilter, setCandidateSkillFilter] = useState<string>('');
  const [candidateLocationFilter, setCandidateLocationFilter] = useState<string>('');
  const [searchedCandidates, setSearchedCandidates] = useState<any[]>([]);
  const [searchingCandidates, setSearchingCandidates] = useState<boolean>(false);

  // Team Management State
  const [teamMembers, setTeamMembers] = useState<any[]>([]);
  const [inviteEmail, setInviteEmail] = useState<string>('');
  const [inviteRole, setInviteRole] = useState<string>('RECRUITER');
  const [inviteTitle, setInviteTitle] = useState<string>('');
  const [invitingMember, setInvitingMember] = useState<boolean>(false);

  // Onboarding Form State — prefilled from employer registration so the
  // company details collected there are not asked again blank.
  const savedRegistration = (() => {
    try {
      return JSON.parse(window.localStorage.getItem('pm_employer_registration') || '{}');
    } catch {
      return {};
    }
  })();
  const [onboardingName, setOnboardingName] = useState<string>(savedRegistration.companyName || '');
  const [onboardingDomain, setOnboardingDomain] = useState<string>(savedRegistration.companyWebsite || '');
  const [onboardingIndustry, setOnboardingIndustry] = useState<string>(savedRegistration.industry || '');
  const [onboardingCompanySize, setOnboardingCompanySize] = useState<string>(savedRegistration.companySize || '');
  const [onboardingSubmitting, setOnboardingSubmitting] = useState<boolean>(false);

  // New Job Modal State
  const [showJobModal, setShowJobModal] = useState<boolean>(false);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [newJobTitle, setNewJobTitle] = useState<string>('');
  const [newJobDesc, setNewJobDesc] = useState<string>('');
  const [newJobLoc, setNewJobLoc] = useState<string>('');
  const [newJobDept, setNewJobDept] = useState<string>('');
  const [newJobRoleCategory, setNewJobRoleCategory] = useState<string>('');
  const [newJobWorkMode, setNewJobWorkMode] = useState<string>('');
  const [newJobExperience, setNewJobExperience] = useState<string>('');
  const [newJobSalary, setNewJobSalary] = useState<string>('');
  const [newJobOpenings, setNewJobOpenings] = useState<string>('');
  const [newJobSkills, setNewJobSkills] = useState<string>('');
  const [newJobScreeningQuestions, setNewJobScreeningQuestions] = useState<string>('');
  const [jobFormError, setJobFormError] = useState<string | null>(null);

  const resetJobForm = () => {
    setEditingJobId(null);
    setNewJobTitle('');
    setNewJobDesc('');
    setNewJobLoc('');
    setNewJobDept('');
    setNewJobRoleCategory('');
    setNewJobWorkMode('');
    setNewJobExperience('');
    setNewJobSalary('');
    setNewJobOpenings('');
    setNewJobSkills('');
    setNewJobScreeningQuestions('');
    setJobFormError(null);
  };

  const openCreateJob = () => {
    resetJobForm();
    setShowJobModal(true);
  };


  const loadEmployerData = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiClient.getEmployerOrg();
      // Handle both unwrapped { organization, currentMember } and envelope { success, data }
      const orgData = (res as any)?.data !== undefined ? (res as any).data : res;
      if (orgData && orgData.organization) {
        setOrg(orgData.organization);
        setMember(orgData.currentMember);

        // Fetch metrics and jobs
        try {
          const [metricRes, jobsRes] = await Promise.all([
            apiClient.getEmployerDashboard(),
            apiClient.getEmployerJobs()
          ]);

          const mData = (metricRes as any)?.data !== undefined ? (metricRes as any).data : metricRes;
          const jData = (jobsRes as any)?.data !== undefined ? (jobsRes as any).data : jobsRes;
          if (mData) setMetrics(mData);
          if (Array.isArray(jData)) setJobs(jData);
        } catch (secondaryErr: any) {
          console.warn('Could not load secondary employer metrics/jobs:', secondaryErr);
        }
      } else {
        // Authenticated user with no employer organization yet
        setOrg(null);
        setMember(null);
      }
    } catch (err: any) {
      if (err.status === 403 || err.status === 404 || err.code === 'FORBIDDEN' || err.code === 'NOT_FOUND') {
        // No employer organization exists for this user -> show onboarding
        setOrg(null);
        setMember(null);
      } else {
        setError(err.message || 'Failed to load employer workspace');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEmployerData();
  }, []);

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setOnboardingSubmitting(true);
      setError(null);
      const website = onboardingDomain.trim() || undefined;
      await apiClient.createEmployerOrg({
        name: onboardingName.trim(),
        domain: website ? website.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') : undefined,
        website,
        industry: onboardingIndustry.trim() || undefined,
        companySize: onboardingCompanySize.trim() || undefined
      });
      try { window.localStorage.removeItem('pm_employer_registration'); } catch { /* ignore */ }
      await loadEmployerData();
    } catch (err: any) {
      setError(err.message || 'Failed to register employer organization');
    } finally {
      setOnboardingSubmitting(false);
    }
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newJobTitle.trim();
    const description = newJobDesc.trim();
    if (title.length < 3) {
      setJobFormError('Job title must be at least 3 characters.');
      return;
    }
    if (description.length < 20) {
      setJobFormError('Job description must be at least 20 characters.');
      return;
    }

    const workModeUpper = (newJobWorkMode || '').toUpperCase();
    const remoteType = !workModeUpper
      ? undefined
      : workModeUpper.includes('HYBRID')
        ? 'HYBRID'
        : workModeUpper.includes('REMOTE')
          ? 'REMOTE'
          : (workModeUpper.includes('SITE') || workModeUpper.includes('ONSITE') || workModeUpper.includes('ON_SITE'))
            ? 'ON_SITE'
            : undefined;

    const expNums = (newJobExperience || '').match(/\d+/g)?.map(Number) || [];
    const experienceMin = expNums.length >= 1 ? expNums[0] : undefined;
    const experienceMax = expNums.length >= 2 ? expNums[1] : experienceMin;

    const rawSal = newJobSalary || '';
    const salaryCurrency = rawSal.includes('₹') || /INR/i.test(rawSal)
      ? 'INR'
      : rawSal.includes('£') || /GBP/i.test(rawSal)
        ? 'GBP'
        : /AED/i.test(rawSal)
          ? 'AED'
          : 'USD';
    const salNums = rawSal.replace(/,/g, '').match(/\d+/g)?.map(Number).filter(n => n > 0) || [];
    const salaryMin = salNums.length >= 1 ? salNums[0] : undefined;
    const salaryMax = salNums.length >= 2 ? salNums[1] : undefined;

    const skillsList = newJobSkills.split(',').map(s => s.trim()).filter(Boolean);

    const openingsParsed = parseInt(newJobOpenings, 10);
    const payload = {
      title,
      description,
      location: newJobLoc.trim() || undefined,
      department: newJobDept.trim() || undefined,
      category: newJobRoleCategory.trim() || undefined,
      roleCategory: newJobRoleCategory.trim() || undefined,
      openings: Number.isFinite(openingsParsed) && openingsParsed > 0 ? openingsParsed : undefined,
      openingsCount: Number.isFinite(openingsParsed) && openingsParsed > 0 ? openingsParsed : undefined,
      remoteType,
      salaryMin,
      salaryMax,
      salaryCurrency: salNums.length > 0 ? salaryCurrency : undefined,
      experienceMin,
      experienceMax,
      skills: skillsList,
      requirements: skillsList,
      responsibilities: [description],
      screeningQuestions: newJobScreeningQuestions.split(',').map(q => q.trim()).filter(Boolean)
    };

    const friendlyError = (err: any): string => {
      const raw = String(err?.message || err?.code || '');
      if (/verif/i.test(raw) && /email/i.test(raw)) {
        return 'Please verify your email first, then publish this job. ' + raw;
      }
      return raw || 'Failed to save job. Please try again.';
    };
    let publishError: string | null = null;
    try {
      setJobFormError(null);
      if (editingJobId) {
        await apiClient.updateEmployerJob(editingJobId, payload);
        setActionSuccess(`Job "${title}" updated.`);
      } else {
        const created: any = await apiClient.createEmployerJob(payload);
        const createdJobId = created?.id || created?.data?.id || created?.job?.id;
        if (!createdJobId) {
          throw new Error('Job creation did not return a valid job ID.');
        }
        // Publish immediately (OWNER/ADMIN); recruiters leave a draft.
        try {
          await apiClient.updateEmployerJobStatus(createdJobId, 'publish');
          setActionSuccess(`Job "${title}" successfully published! Candidates can apply directly.`);
        } catch (publishErr: any) {
          // Show the real reason (e.g. email not verified) instead of a
          // silent "saved as draft" — the job is a draft until fixed.
          // Kept aside and re-shown after reload (which clears errors).
          publishError = friendlyError(publishErr);
          setActionSuccess(`Job "${title}" saved as draft — it is not live yet.`);
        }
      }
      setShowJobModal(false);
      resetJobForm();
      await loadEmployerData();
      if (publishError) setError(publishError);
    } catch (err: any) {
      setJobFormError(friendlyError(err));
    }
  };

  const handleEditJob = (job: any) => {
    setJobFormError(null);
    setEditingJobId(job.id);
    setNewJobTitle(job.title || '');
    setNewJobDesc(job.description || '');
    setNewJobLoc(job.location || '');
    setNewJobDept(job.department || '');
    setNewJobRoleCategory(job.roleCategory || job.category || '');
    const modeRaw = String(job.workMode || job.remoteType || '').toUpperCase();
    setNewJobWorkMode(
      modeRaw.includes('HYBRID') ? 'Hybrid'
        : modeRaw.includes('REMOTE') ? 'Remote'
          : (modeRaw.includes('SITE') || modeRaw.includes('ONSITE')) ? 'Onsite'
            : ''
    );
    if (typeof job.experience === 'string' && job.experience.trim()) {
      setNewJobExperience(job.experience);
    } else if (job.experienceMin != null && job.experienceMax != null) {
      setNewJobExperience(`${job.experienceMin} - ${job.experienceMax} years`);
    } else if (job.experienceMin != null) {
      setNewJobExperience(`${job.experienceMin} years`);
    } else if (job.experienceMax != null) {
      setNewJobExperience(`0 - ${job.experienceMax} years`);
    } else {
      setNewJobExperience('');
    }
    if (typeof job.salary === 'string' && job.salary.trim()) {
      setNewJobSalary(job.salary);
    } else if (job.salaryMin != null || job.salaryMax != null) {
      const symbol = job.salaryCurrency === 'GBP' ? '£'
        : job.salaryCurrency === 'AED' ? 'AED '
          : job.salaryCurrency === 'USD' ? '$' : '₹ ';
      const fmt = (n: number) => Number(n).toLocaleString('en-IN');
      setNewJobSalary(
        job.salaryMin != null && job.salaryMax != null
          ? `${symbol}${fmt(job.salaryMin)} - ${fmt(job.salaryMax)} P.A.`
          : `${symbol}${fmt(job.salaryMin ?? job.salaryMax)} P.A.`
      );
    } else {
      setNewJobSalary('');
    }
    const openings = job.openingsCount ?? job.openings;
    setNewJobOpenings(openings != null ? String(openings) : '');
    const skillNames = (Array.isArray(job.skills) && job.skills.length > 0 ? job.skills : (job.requirements || []))
      .map((s: any) => (typeof s === 'string' ? s : s?.name))
      .filter(Boolean);
    setNewJobSkills(skillNames.join(', '));
    setNewJobScreeningQuestions(
      Array.isArray(job.screeningQuestions)
        ? job.screeningQuestions.join(', ')
        : (job.screeningQuestions || '')
    );
    setShowJobModal(true);
  };

  const handleJobLifecycle = async (jobId: string, action: 'publish' | 'pause' | 'close') => {
    try {
      await apiClient.updateEmployerJobStatus(jobId, action);
      await loadEmployerData();
    } catch (err: any) {
      const raw = String(err?.message || '');
      setError(/verif/i.test(raw) && /email/i.test(raw)
        ? 'Please verify your email first, then publish this job. ' + raw
        : raw || 'Action failed. Please try again.');
    }
  };

  const handleViewApplicants = async (jobId: string) => {
    try {
      setSelectedJobId(jobId);
      const res: any = await apiClient.getJobApplicants(jobId);
      const appData = res?.data !== undefined ? res.data : res;
      const list = Array.isArray(appData) ? appData : [];
      setApplicants(list.map((a: any) => ({
        ...a,
        stage: a.reviews?.[0]?.stage || 'NEW',
        screeningAnswers: a.screeningAnswers || a.customAnswers || {}
      })));
    } catch (err: any) {
      alert(err.message || 'Failed to fetch applicants');
    }
  };

  const handleUpdateApplicantStage = async (applicantId: string, newStage: string) => {
    try {
      await apiClient.updateApplicantStage(applicantId, { stage: newStage });
      setApplicants(prev => prev.map(a => a.id === applicantId ? { ...a, stage: newStage, reviews: [{ stage: newStage }] } : a));
      setActionSuccess(`Candidate moved to ${newStage} — their tracker has been updated.`);
    } catch (err: any) {
      alert(err.message || 'Failed to update applicant status');
    }
  };

  const handleConnectCareers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!careersUrlInput.trim()) return;
    try {
      setConnectingCareers(true);
      setError(null);
      setActionSuccess(null);
      const res = await apiClient.connectEmployerCareersUrl(careersUrlInput.trim());
      const connData = (res as any)?.data !== undefined ? (res as any).data : res;
      setCareersConnectionResult(connData);
      setActionSuccess('Careers URL connected successfully. Jobs imported and mapped to your organization.');
      await loadEmployerData();
    } catch (err: any) {
      setError(err.message || 'Failed to connect careers URL');
    } finally {
      setConnectingCareers(false);
    }
  };

  const handleSearchCandidates = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    try {
      setSearchingCandidates(true);
      setError(null);
      const res = await apiClient.searchEmployerCandidates({
        query: candidateSearchQuery || undefined,
        skills: candidateSkillFilter || undefined,
        location: candidateLocationFilter || undefined
      });
      const candList = (res as any)?.candidates || (Array.isArray(res) ? res : (res as any)?.data || []);
      setSearchedCandidates(candList);
    } catch (err: any) {
      setError(err.message || 'Failed to search candidate talent pool');
    } finally {
      setSearchingCandidates(false);
    }
  };

  const handleLoadTeam = async () => {
    try {
      const res = await apiClient.getEmployerMembers();
      const teamData = (res as any)?.data !== undefined ? (res as any).data : res;
      if (Array.isArray(teamData)) {
        setTeamMembers(teamData);
      }
    } catch (err: any) {
      console.error('Failed to load team members:', err);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    try {
      setInvitingMember(true);
      setError(null);
      setActionSuccess(null);
      await apiClient.inviteEmployerMember({
        email: inviteEmail.trim(),
        role: inviteRole,
        title: inviteTitle.trim() || undefined
      });
      setActionSuccess(`Invited ${inviteEmail} to team.`);
      setInviteEmail('');
      setInviteTitle('');
      await handleLoadTeam();
    } catch (err: any) {
      setError(err.message || 'Failed to invite team member');
    } finally {
      setInvitingMember(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'candidates' && searchedCandidates.length === 0) {
      handleSearchCandidates();
    }
    if (activeTab === 'team') {
      handleLoadTeam();
    }
  }, [activeTab]);

  if (loading) {
    return (

      <div className="employer-page">
        <div style={{ textAlign: 'center', padding: '4rem' }}>
          <Spinner size={32} label="Loading your workspace..." />
        </div>
      </div>
    );
  }

  // Not on-boarded yet
  if (!org) {
    return (
      <div className="employer-page">
        <div className="onboarding-box">
          <Building size={48} color="var(--accent-primary)" style={{ margin: '0 auto 1.5rem' }} />
          <h2 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.75rem' }}>
            Set up your company
          </h2>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '2rem' }}>
            Set up your company to post jobs and see candidate applications.
          </p>

          {error && (
            <div style={{ padding: '0.75rem', background: 'rgba(239, 68, 68, 0.1)', color: '#dc2626', borderRadius: 'var(--radius-md)', marginBottom: '1.5rem' }}>
              {error}
            </div>
          )}

          <form onSubmit={handleCreateOrg}>
            <div className="form-field">
              <label className="form-label">Company name</label>
              <input
                className="form-input"
                type="text"
                required
                placeholder="e.g. Acme Corporation"
                value={onboardingName}
                onChange={(e) => setOnboardingName(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label className="form-label">Company website (optional)</label>
              <input
                className="form-input"
                type="text"
                placeholder="e.g. https://yourcompany.com"
                value={onboardingDomain}
                onChange={(e) => setOnboardingDomain(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label className="form-label">Industry (optional)</label>
              <input
                className="form-input"
                type="text"
                placeholder="e.g. Technology & IT"
                value={onboardingIndustry}
                onChange={(e) => setOnboardingIndustry(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label className="form-label">Company size (optional)</label>
              <input
                className="form-input"
                type="text"
                placeholder="e.g. 50-200"
                value={onboardingCompanySize}
                onChange={(e) => setOnboardingCompanySize(e.target.value)}
              />
            </div>
            <button
              type="submit"
              disabled={onboardingSubmitting}
              className="action-btn action-primary"
              style={{ width: '100%', padding: '0.875rem', marginTop: '1rem' }}
            >
              {onboardingSubmitting ? 'Registering...' : 'Save company and continue'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="employer-page">
      <div className="employer-header">
        <h1 className="employer-title">
          <Building size={28} />
          {org.name} Workspace
        </h1>
        <p className="employer-subtitle">
          Recruitment Portal • Member Role: <strong>{member?.role}</strong>
        </p>
      </div>

      {metrics && (
        <div className="metrics-grid">
          <div className="metric-card">
            <div className="metric-icon-wrap">
              <Briefcase size={24} />
            </div>
            <div>
              <div className="metric-val">{metrics.jobs.active}</div>
              <div className="metric-label">Active Job Openings</div>
            </div>
          </div>
          <div className="metric-card">
            <div className="metric-icon-wrap">
              <Users size={24} />
            </div>
            <div>
              <div className="metric-val">{metrics.applicants.total}</div>
              <div className="metric-label">Total Applicants</div>
            </div>
          </div>
          <div className="metric-card">
            <div className="metric-icon-wrap">
              <Clock size={24} />
            </div>
            <div>
              <div className="metric-val">{metrics.jobs.draft}</div>
              <div className="metric-label">Draft jobs</div>
            </div>
          </div>
          <div className="metric-card">
            <div className="metric-icon-wrap">
              <CheckCircle size={24} />
            </div>
            <div>
              <div className="metric-val">{metrics.applicants.new}</div>
              <div className="metric-label">New Submissions</div>
            </div>
          </div>
        </div>
      )}

      {/* Tab Navigation */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--border-subtle)', marginBottom: '1.5rem', overflowX: 'auto', paddingBottom: '4px' }}>
        <button
          onClick={() => setActiveTab('jobs')}
          style={{
            padding: '8px 16px',
            borderRadius: '6px',
            border: 'none',
            background: activeTab === 'jobs' ? 'var(--accent-primary)' : 'transparent',
            color: activeTab === 'jobs' ? '#fff' : 'var(--text-secondary)',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <Briefcase size={16} />
          <span>Job Openings ({jobs.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('careers')}
          style={{
            padding: '8px 16px',
            borderRadius: '6px',
            border: 'none',
            background: activeTab === 'careers' ? 'var(--accent-primary)' : 'transparent',
            color: activeTab === 'careers' ? '#fff' : 'var(--text-secondary)',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <Globe size={16} />
          <span>Connect Careers Page</span>
        </button>

        <button
          onClick={() => setActiveTab('candidates')}
          style={{
            padding: '8px 16px',
            borderRadius: '6px',
            border: 'none',
            background: activeTab === 'candidates' ? 'var(--accent-primary)' : 'transparent',
            color: activeTab === 'candidates' ? '#fff' : 'var(--text-secondary)',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <UserCheck size={16} />
          <span>Candidate Discovery</span>
        </button>

        <button
          onClick={() => setActiveTab('team')}
          style={{
            padding: '8px 16px',
            borderRadius: '6px',
            border: 'none',
            background: activeTab === 'team' ? 'var(--accent-primary)' : 'transparent',
            color: activeTab === 'team' ? '#fff' : 'var(--text-secondary)',
            fontWeight: 600,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <Users size={16} />
          <span>Team</span>
        </button>
      </div>

      {actionSuccess && (
        <div style={{ padding: '0.75rem 1rem', background: 'rgba(34, 197, 94, 0.1)', color: '#15803d', border: '1px solid rgba(34, 197, 94, 0.2)', borderRadius: 'var(--radius-md)', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <ShieldCheck size={18} />
          <span>{actionSuccess}</span>
        </div>
      )}

      {error && (
        <div style={{ padding: '0.75rem 1rem', background: 'rgba(239, 68, 68, 0.1)', color: '#dc2626', border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: 'var(--radius-md)', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      )}

      {/* TAB 1: Organization Jobs & Applicant Pipeline */}
      {activeTab === 'jobs' && (
        <>
          <div className="employer-section">
            <div className="section-head-bar">
              <h2 className="section-title">Job Openings ({jobs.length})</h2>
              <button
                onClick={openCreateJob}
                className="action-btn action-primary"
                style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
              >
                <PlusCircle size={16} />
                Post a job
              </button>
            </div>

            {jobs.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>
                No jobs posted yet. Connect your careers page or post your first job.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="job-table">
                  <thead>
                    <tr>
                      <th>Job Title</th>
                      <th>Location</th>
                      <th>Status</th>
                      <th>Applicants</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.map((job) => (
                      <tr key={job.id}>
                        <td style={{ fontWeight: 600 }}>{job.title}</td>
                        <td>{job.location || 'Remote'}</td>
                        <td>
                          <span className={`status-badge status-${job.organizationJobStatus?.toLowerCase() || 'published'}`}>
                            {job.organizationJobStatus || 'PUBLISHED'}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            onClick={() => handleViewApplicants(job.id)}
                            className="action-btn action-outline"
                            style={{ padding: '4px 10px', fontWeight: 600 }}
                            title="View applicants for this job"
                          >
                            {job.applicantCount || 0}
                          </button>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <button
                              onClick={() => handleViewApplicants(job.id)}
                              className="action-btn action-outline"
                            >
                              View applicants
                            </button>
                            {(job.organizationJobStatus === 'DRAFT' || job.organizationJobStatus === 'PAUSED' || job.organizationJobStatus === 'CLOSED') && (
                              <button
                                onClick={() => handleJobLifecycle(job.id, 'publish')}
                                className="action-btn action-primary"
                              >
                                {job.organizationJobStatus === 'DRAFT' ? 'Publish' : 'Make Live'}
                              </button>
                            )}
                            {job.organizationJobStatus === 'DRAFT' && (
                              <button
                                onClick={async () => {
                                  if (!window.confirm(`Delete draft job "${job.title}"? This cannot be undone.`)) return;
                                  try {
                                    await apiClient.deleteEmployerJob(job.id);
                                    await loadEmployerData();
                                  } catch (err: any) {
                                    alert(err.message || 'Failed to delete draft job');
                                  }
                                }}
                                className="action-btn action-outline"
                                style={{ color: '#dc2626', borderColor: 'rgba(220, 38, 38, 0.3)' }}
                              >
                                Delete
                              </button>
                            )}
                            {job.organizationJobStatus === 'PUBLISHED' && (
                              <button
                                onClick={() => handleJobLifecycle(job.id, 'pause')}
                                className="action-btn action-outline"
                              >
                                Pause
                              </button>
                            )}
                            <button
                              onClick={() => handleEditJob(job)}
                              className="action-btn action-outline"
                            >
                              Edit
                            </button>
                            {(job.organizationJobStatus === 'PUBLISHED' || job.organizationJobStatus === 'PAUSED') && (
                              <button
                                onClick={() => handleJobLifecycle(job.id, 'close')}
                                className="action-btn action-outline"
                              >
                                Close
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Applicant Detail View */}
          {selectedJobId && (
            <div className="employer-section">
              <div className="section-head-bar">
                <h2 className="section-title">
                  Applicants ({applicants.length})
                </h2>
                <button
                  onClick={() => setSelectedJobId(null)}
                  className="action-btn action-outline"
                >
                  Close
                </button>
              </div>

              {applicants.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>
                  No applications received for this job posting yet.
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="job-table">
                    <thead>
                      <tr>
                        <th>Candidate</th>
                        <th>Contact & Location</th>
                        <th>Submitted Resume</th>
                        <th>Answers</th>
                        <th>Stage</th>
                        <th>Applied Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {applicants.map((app) => (
                        <tr key={app.id}>
                          <td style={{ fontWeight: 600 }}>
                            <div>{app.candidateProfile.fullName}</div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{app.candidateProfile.headline || '—'}</div>
                          </td>
                          <td style={{ fontSize: '0.8125rem' }}>
                            <div>{app.candidateProfile.email || '—'}</div>
                            <div style={{ color: 'var(--text-muted)' }}>{app.candidateProfile.phone || app.candidateProfile.location || '—'}</div>
                          </td>
                          <td style={{ fontSize: '0.8125rem' }}>
                            <span style={{ fontWeight: 600 }}>{app.resumeVersion?.versionName || app.resumeVersion?.title || 'Resume'}</span>
                            {(app.resumeVersion || app.resumeDownloadUrl || app.resumeId) && (
                              <div style={{ marginTop: '4px' }}>
                                <button
                                  type="button"
                                  className="action-btn action-outline"
                                  style={{ padding: '3px 10px', fontSize: '0.75rem' }}
                                  onClick={async () => {
                                    try {
                                      await apiClient.downloadEmployerApplicantResume(app.id, app.resumeDownloadUrl);
                                    } catch (err: any) {
                                      setError(err?.message || 'Could not download this resume. Please try again.');
                                    }
                                  }}
                                >
                                  Download resume
                                </button>
                              </div>
                            )}
                          </td>
                          <td style={{ fontSize: '0.75rem', maxWidth: '200px' }}>
                            {(app.screeningAnswers || app.customAnswers) && Object.keys(app.screeningAnswers || app.customAnswers).length > 0 ? (
                              Object.entries(app.screeningAnswers || app.customAnswers).map(([k, v], idx) => (
                                <div key={idx} style={{ marginBottom: '2px' }}>
                                  <strong>{k.slice(0, 25)}...:</strong> {String(v)}
                                </div>
                              ))
                            ) : (
                              <span style={{ color: 'var(--text-muted)' }}>No answers</span>
                            )}
                          </td>
                          <td>
                            <select
                              value={app.stage || app.reviews?.[0]?.stage || 'NEW'}
                              onChange={(e) => handleUpdateApplicantStage(app.id, e.target.value)}
                              style={{
                                padding: '4px 8px',
                                borderRadius: '6px',
                                border: '1px solid var(--border-primary)',
                                background: 'var(--bg-surface)',
                                color: 'var(--text-primary)',
                                fontSize: '0.8125rem',
                                fontWeight: 600
                              }}
                            >
                              {EMPLOYER_STAGE_OPTIONS.map(opt => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                          </td>
                          <td style={{ color: 'var(--text-muted)', fontSize: '0.8125rem' }}>
                            {app.appliedAt ? new Date(app.appliedAt).toLocaleDateString() : 'Recent'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* TAB 2: Connect Careers Page */}
      {activeTab === 'careers' && (
        <div className="employer-section">
          <div className="section-head-bar">
            <div>
              <h2 className="section-title">Connect Careers Page</h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Pilot Mama analyzes your company careers site, discovers open roles automatically, and synchronizes jobs continuously.
              </p>
            </div>
          </div>

          <form onSubmit={handleConnectCareers} style={{ maxWidth: '640px', marginTop: '1rem' }}>
            <div className="form-field">
              <label className="form-label">Company Careers URL</label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  className="form-input"
                  type="url"
                  required
                  placeholder="https://company.com/careers"
                  value={careersUrlInput}
                  onChange={(e) => setCareersUrlInput(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={connectingCareers}
                  className="action-btn action-primary"
                  style={{ whiteSpace: 'nowrap' }}
                >
                  {connectingCareers ? 'Analyzing & Syncing...' : 'Connect & Import'}
                </button>
              </div>
            </div>
          </form>

          {careersConnectionResult && (
            <div style={{ marginTop: '1.5rem', padding: '1.25rem', background: 'var(--bg-canvas)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)' }}>
              <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.5rem' }}>
                Source Discovery Summary
              </h3>
              <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                Detected Platform: <strong>{careersConnectionResult.discovery?.atsType || careersConnectionResult.discovery?.detectedType}</strong> • Strategy: <strong>{careersConnectionResult.discovery?.strategy}</strong>
              </p>
              <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                Jobs Found: <strong>{careersConnectionResult.discovery?.jobCount}</strong> • Sync Status: <strong>Complete</strong>
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Find candidates */}
      {activeTab === 'candidates' && (
        <div className="employer-section">
          <div className="section-head-bar">
            <div>
              <h2 className="section-title">Candidate Talent Discovery</h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Search verified candidate profiles who have opted into employer discovery.
              </p>
            </div>
          </div>

          <form onSubmit={handleSearchCandidates} style={{ display: 'flex', gap: '8px', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
            <input
              className="form-input"
              style={{ flex: 1, minWidth: '200px' }}
              placeholder="Search by role, keyword, or summary..."
              value={candidateSearchQuery}
              onChange={(e) => setCandidateSearchQuery(e.target.value)}
            />
            <input
              className="form-input"
              style={{ width: '180px' }}
              placeholder="Skills (e.g. React, Python)"
              value={candidateSkillFilter}
              onChange={(e) => setCandidateSkillFilter(e.target.value)}
            />
            <input
              className="form-input"
              style={{ width: '180px' }}
              placeholder="Location (e.g. Chennai)"
              value={candidateLocationFilter}
              onChange={(e) => setCandidateLocationFilter(e.target.value)}
            />
            <button
              type="submit"
              disabled={searchingCandidates}
              className="action-btn action-primary"
            >
              {searchingCandidates ? 'Searching...' : 'Search'}
            </button>
          </form>

          {searchedCandidates.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>
              No candidates found matching filters.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '1rem' }}>
              {searchedCandidates.map((c) => (
                <div
                  key={c.id}
                  style={{
                    padding: '1.25rem',
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)'
                  }}
                >
                  <h4 style={{ fontWeight: 700, fontSize: '1.05rem', marginBottom: '0.25rem' }}>
                    {c.fullName}
                  </h4>
                  <div style={{ color: 'var(--accent-primary)', fontSize: '0.875rem', fontWeight: 500, marginBottom: '0.5rem' }}>
                    {c.headline || 'Software Professional'}
                  </div>
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginBottom: '0.75rem' }}>
                    {c.location || 'Remote'}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                    {c.skills?.map((s: any, idx: number) => (
                      <span
                        key={idx}
                        style={{
                          fontSize: '0.75rem',
                          padding: '2px 8px',
                          background: '#eef2ff',
                          color: 'var(--accent-primary)',
                          borderRadius: '4px'
                        }}
                      >
                        {s.skill?.name || s.name}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Team & Roles */}
      {activeTab === 'team' && (
        <div className="employer-section">
          <div className="section-head-bar">
            <div>
              <h2 className="section-title">Team members</h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Manage recruitment permissions across recruiters, hiring managers, and administrators.
              </p>
            </div>
          </div>

          <form onSubmit={handleInviteMember} style={{ display: 'flex', gap: '8px', marginBottom: '1.5rem', flexWrap: 'wrap', maxWidth: '720px' }}>
            <input
              className="form-input"
              type="email"
              required
              style={{ flex: 1, minWidth: '220px' }}
              placeholder="Teammate Email..."
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
            />
            <input
              className="form-input"
              style={{ width: '160px' }}
              placeholder="Title (e.g. Senior Recruiter)"
              value={inviteTitle}
              onChange={(e) => setInviteTitle(e.target.value)}
            />
            <select
              className="form-input"
              style={{ width: '150px' }}
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value)}
            >
              <option value="RECRUITER">Recruiter</option>
              <option value="HIRING_MANAGER">Hiring Manager</option>
              <option value="ADMIN">Admin</option>
            </select>
            <button
              type="submit"
              disabled={invitingMember}
              className="action-btn action-primary"
            >
              {invitingMember ? 'Inviting...' : 'Invite'}
            </button>
          </form>

          <table className="job-table">
            <thead>
              <tr>
                <th>Member Email</th>
                <th>Role</th>
                <th>Title</th>
                <th>Joined Date</th>
              </tr>
            </thead>
            <tbody>
              {teamMembers.map((m) => (
                <tr key={m.id}>
                  <td style={{ fontWeight: 600 }}>{m.user?.email}</td>
                  <td>
                    <span className="status-badge status-published">{m.role}</span>
                  </td>
                  <td>{m.title || m.role}</td>
                  <td style={{ color: 'var(--text-muted)' }}>
                    {new Date(m.joinedAt).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}


      {/* Create Job Modal */}
      {showJobModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: '1rem', overflowY: 'auto' }}>
          <div style={{ background: 'var(--bg-surface)', padding: '2rem', borderRadius: 'var(--radius-lg)', width: '100%', maxWidth: '680px', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ fontSize: '1.35rem', fontWeight: 700, marginBottom: '1.25rem' }}>
              {editingJobId ? 'Edit job' : 'Post a new job'}
            </h3>
            {jobFormError && (
              <div role="alert" style={{ padding: '0.75rem 1rem', background: 'rgba(239, 68, 68, 0.1)', color: '#dc2626', border: '1px solid rgba(239, 68, 68, 0.25)', borderRadius: 'var(--radius-md)', marginBottom: '1rem', fontWeight: 600 }}>
                {jobFormError}
              </div>
            )}
            <form onSubmit={handleCreateJob} style={{ display: 'flex', flexDirection: 'column', gap: '0.875rem' }}>
              <div className="form-field">
                <label className="form-label">Job title</label>
                <input
                  className="form-input"
                  required
                  placeholder="e.g. QA Engineer"
                  value={newJobTitle}
                  onChange={(e) => setNewJobTitle(e.target.value)}
                />
              </div>

              <div className="job-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="form-field">
                  <label className="form-label">Department</label>
                  <input
                    className="form-input"
                    placeholder="e.g. Engineering (optional)"
                    value={newJobDept}
                    onChange={(e) => setNewJobDept(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">Job category</label>
                  <input
                    className="form-input"
                    placeholder="e.g. Software Testing (optional)"
                    value={newJobRoleCategory}
                    onChange={(e) => setNewJobRoleCategory(e.target.value)}
                  />
                </div>
              </div>

              <div className="job-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="form-field">
                  <label className="form-label">Location</label>
                  <LocationInput
                    placeholder="e.g. Chennai, Tamil Nadu, India"
                    inputClassName="form-input"
                    value={newJobLoc}
                    onChange={setNewJobLoc}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">Work Mode</label>
                  <select
                    className="form-input"
                    value={newJobWorkMode}
                    onChange={(e) => setNewJobWorkMode(e.target.value)}
                    aria-label="Work mode"
                  >
                    <option value="">Select work mode (optional)</option>
                    <option value="Hybrid">Hybrid</option>
                    <option value="Remote">Remote</option>
                    <option value="Onsite">Onsite</option>
                  </select>
                </div>
              </div>

              <div className="job-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem' }}>
                <div className="form-field">
                  <label className="form-label">Experience Required</label>
                  <input
                    className="form-input"
                    placeholder="e.g. 2 - 5 years (optional)"
                    value={newJobExperience}
                    onChange={(e) => setNewJobExperience(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">Salary Range</label>
                  <input
                    className="form-input"
                    placeholder="e.g. ₹ 6,00,000 - 9,00,000 P.A. (optional)"
                    value={newJobSalary}
                    onChange={(e) => setNewJobSalary(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">How many openings?</label>
                  <input
                    className="form-input"
                    type="number"
                    min="1"
                    placeholder="e.g. 1"
                    value={newJobOpenings}
                    onChange={(e) => setNewJobOpenings(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-field">
                <label className="form-label">Skills needed (separate with commas)</label>
                <input
                  className="form-input"
                  placeholder="e.g. React, TypeScript (optional)"
                  value={newJobSkills}
                  onChange={(e) => setNewJobSkills(e.target.value)}
                />
              </div>

              <div className="form-field">
                <label className="form-label">Questions for candidates (separate with commas)</label>
                <input
                  className="form-input"
                  placeholder="Optional — separate questions with commas"
                  value={newJobScreeningQuestions}
                  onChange={(e) => setNewJobScreeningQuestions(e.target.value)}
                />
              </div>

              <div className="form-field">
                <label className="form-label">Job description</label>
                <textarea
                  className="form-input"
                  style={{ minHeight: '100px' }}
                  required
                  placeholder="What will this person do every day? What should they know?"
                  value={newJobDesc}
                  onChange={(e) => setNewJobDesc(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1rem' }}>
                <button
                  type="button"
                  onClick={() => { setShowJobModal(false); resetJobForm(); }}
                  className="action-btn action-outline"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="action-btn action-primary"
                >
                  {editingJobId ? 'Save changes' : 'Publish job'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
