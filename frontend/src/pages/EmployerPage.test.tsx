import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { EMPLOYER_STAGE_OPTIONS } from '../types/employer';

const mocks = vi.hoisted(() => ({
  getEmployerOrg: vi.fn(),
  getEmployerDashboard: vi.fn(),
  getEmployerJobs: vi.fn(),
  getJobApplicants: vi.fn(),
  updateApplicantStage: vi.fn(),
  createEmployerJob: vi.fn(),
  updateEmployerJob: vi.fn(),
  updateEmployerJobStatus: vi.fn(),
  downloadEmployerApplicantResume: vi.fn()
}));
vi.mock('../api/client', () => ({ apiClient: mocks }));

import { EmployerPage } from './EmployerPage';

describe('employer stage dropdown', () => {
  it('stage values match the backend EmployerApplicationStage enum', () => {
    expect(EMPLOYER_STAGE_OPTIONS.map(o => o.value)).toEqual([
      'NEW',
      'SCREENING',
      'INTERVIEW',
      'OFFER',
      'HIRED',
      'REJECTED',
      'ARCHIVED'
    ]);
    expect(EMPLOYER_STAGE_OPTIONS.find(o => o.value === 'SCREENING')?.label).toBe('Shortlisted');
    expect(EMPLOYER_STAGE_OPTIONS.find(o => o.value === 'INTERVIEW')?.label).toBe(
      'Called for Interview'
    );
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getEmployerOrg.mockResolvedValue({
      data: {
        organization: { id: 'org-1', name: 'Acme', verificationStatus: 'VERIFIED' },
        currentMember: { id: 'm1', role: 'OWNER' }
      }
    });
    mocks.getEmployerDashboard.mockResolvedValue({
      data: { jobs: { total: 1, active: 1, draft: 0, closed: 0 }, applicants: { total: 1, new: 1 } }
    });
    mocks.getEmployerJobs.mockResolvedValue({
      data: [
        {
          id: 'job-1',
          title: 'Engineer',
          location: 'Bangalore',
          organizationJobStatus: 'PUBLISHED',
          status: 'ACTIVE',
          _count: { applications: 1 }
        }
      ]
    });
    mocks.getJobApplicants.mockResolvedValue({
      data: [
        {
          id: 'app-1',
          candidateProfile: { fullName: 'Asha Rao', email: 'asha@example.com', headline: 'QA' },
          resumeVersion: { versionName: 'Master Resume' },
          customAnswers: { 'Notice period?': '30 days' },
          resumeDownloadUrl: '/employer/applications/app-1/resume/download',
          reviews: [{ stage: 'NEW' }],
          appliedAt: '2026-12-20T00:00:00.000Z'
        }
      ]
    });
    mocks.updateApplicantStage.mockResolvedValue({ success: true, data: {} });
  });

  it('renders stage options and sends the enum value on change', async () => {
    render(<EmployerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /View applicants/ }));
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();

    const select = screen.getByDisplayValue('New (Applied)') as HTMLSelectElement;
    const optionValues = within(select)
      .getAllByRole('option')
      .map(o => (o as HTMLOptionElement).value);
    expect(optionValues).toEqual(EMPLOYER_STAGE_OPTIONS.map(o => o.value));

    // screening answers come from customAnswers; resume download is wired
    expect(screen.getByText(/30 days/)).toBeInTheDocument();
    mocks.downloadEmployerApplicantResume.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Download resume' }));
    expect(mocks.downloadEmployerApplicantResume).toHaveBeenCalledWith(
      'app-1', '/employer/applications/app-1/resume/download'
    );

    fireEvent.change(select, { target: { value: 'SCREENING' } });
    expect(mocks.updateApplicantStage).toHaveBeenCalledWith('app-1', { stage: 'SCREENING' });
    expect(await screen.findByText(/Candidate moved to SCREENING/)).toBeInTheDocument();
  });
});

describe('employer job form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getEmployerOrg.mockResolvedValue({
      data: {
        organization: { id: 'org-1', name: 'Acme', verificationStatus: 'VERIFIED' },
        currentMember: { id: 'm1', role: 'OWNER' }
      }
    });
    mocks.getEmployerDashboard.mockResolvedValue({
      data: { jobs: { total: 1, active: 1, draft: 0, closed: 0 }, applicants: { total: 1, new: 1 } }
    });
    mocks.getEmployerJobs.mockResolvedValue({
      data: [{
        id: 'job-1', title: 'Engineer', location: 'Chennai',
        organizationJobStatus: 'PUBLISHED', status: 'ACTIVE'
      }]
    });
  });

  it('opens blank (no fake defaults) and sends department/category/openings', async () => {
    mocks.createEmployerJob.mockResolvedValue({ data: { id: 'job-new' } });
    mocks.updateEmployerJobStatus.mockResolvedValue({ success: true, data: {} });
    render(<EmployerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Post a job/ }));
    expect(screen.getByRole('heading', { name: 'Post a new job' })).toBeInTheDocument();
    // every previously-faked field starts empty
    expect(screen.getByPlaceholderText(/6,00,000/)).toHaveValue('');
    expect(screen.getByPlaceholderText(/2 - 5 years/)).toHaveValue('');
    expect(screen.getByPlaceholderText(/React, TypeScript/)).toHaveValue('');
    expect(screen.getByPlaceholderText(/separate questions/)).toHaveValue('');
    expect(screen.getByPlaceholderText(/Engineering \(optional\)/)).toHaveValue('');
    expect(screen.getByPlaceholderText('e.g. 1')).toHaveValue(null);
    expect(screen.getByLabelText('Work mode')).toHaveValue('');
    expect(screen.queryByDisplayValue(/12,00,000/)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(/Selenium/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('e.g. QA Engineer'), { target: { value: 'QA Engineer' } });
    fireEvent.change(screen.getByPlaceholderText(/What will this person do/), {
      target: { value: 'Test our Chennai product with the team every day.' }
    });
    fireEvent.change(screen.getByPlaceholderText(/Engineering \(optional\)/), { target: { value: 'Quality' } });
    fireEvent.change(screen.getByPlaceholderText(/Software Testing \(optional\)/), { target: { value: 'Testing' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 1'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish job' }));

    await vi.waitFor(() => expect(mocks.createEmployerJob).toHaveBeenCalled());
    const payload = mocks.createEmployerJob.mock.calls.at(-1)[0];
    expect(payload.department).toBe('Quality');
    expect(payload.roleCategory).toBe('Testing');
    expect(payload.openingsCount).toBe(3);
    expect(payload.salaryMin).toBeUndefined();
    expect(payload.experienceMin).toBeUndefined();
    expect(payload.skills).toEqual([]);
    expect(payload.screeningQuestions).toEqual([]);
    expect(payload.remoteType).toBeUndefined();
  });

  it('edit restores salary/experience/work mode/skills/questions/dept/category/openings', async () => {
    mocks.getEmployerJobs.mockResolvedValue({
      data: [{
        id: 'job-9', title: 'Designer', description: 'Design Chennai product screens daily.',
        location: 'Chennai', organizationJobStatus: 'PUBLISHED', status: 'ACTIVE',
        department: 'Design', roleCategory: 'UI', openingsCount: 4,
        remoteType: 'REMOTE', experienceMin: 1, experienceMax: 3,
        salaryMin: 600000, salaryMax: 900000, salaryCurrency: 'INR',
        skills: [{ name: 'Figma' }], requirements: ['Figma'],
        screeningQuestions: ['Portfolio link?']
      }]
    });
    mocks.updateEmployerJob.mockResolvedValue({ success: true, data: {} });
    render(<EmployerPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByPlaceholderText(/6,00,000/)).toHaveValue('₹ 6,00,000 - 9,00,000 P.A.');
    expect(screen.getByPlaceholderText(/2 - 5 years/)).toHaveValue('1 - 3 years');
    expect(screen.getByLabelText('Work mode')).toHaveValue('Remote');
    expect(screen.getByPlaceholderText(/React, TypeScript/)).toHaveValue('Figma');
    expect(screen.getByPlaceholderText(/separate questions/)).toHaveValue('Portfolio link?');
    expect(screen.getByPlaceholderText(/Engineering \(optional\)/)).toHaveValue('Design');
    expect(screen.getByPlaceholderText(/Software Testing \(optional\)/)).toHaveValue('UI');
    expect(screen.getByPlaceholderText('e.g. 1')).toHaveValue(4);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await vi.waitFor(() => expect(mocks.updateEmployerJob).toHaveBeenCalled());
    const [id, payload] = mocks.updateEmployerJob.mock.calls.at(-1);
    expect(id).toBe('job-9');
    expect(payload.salaryMin).toBe(600000);
    expect(payload.salaryMax).toBe(900000);
    expect(payload.experienceMin).toBe(1);
    expect(payload.experienceMax).toBe(3);
    expect(payload.remoteType).toBe('REMOTE');
    expect(payload.openingsCount).toBe(4);
  });

  it('shows verify-email error clearly when publish is blocked', async () => {
    mocks.createEmployerJob.mockResolvedValue({ data: { id: 'job-new' } });
    mocks.updateEmployerJobStatus.mockRejectedValue(
      new Error('Email not verified. Verify your email to publish jobs.')
    );
    render(<EmployerPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Post a job/ }));
    fireEvent.change(screen.getByPlaceholderText('e.g. QA Engineer'), { target: { value: 'QA Engineer' } });
    fireEvent.change(screen.getByPlaceholderText(/What will this person do/), {
      target: { value: 'Test our Chennai product with the team every day.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish job' }));
    expect(await screen.findByText(/Please verify your email first/)).toBeInTheDocument();
    expect(screen.getByText(/saved as draft — it is not live yet/)).toBeInTheDocument();
  });
});
