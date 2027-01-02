import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  listResumes: vi.fn(),
  listResumeVersions: vi.fn(),
  applyInternal: vi.fn()
}));
vi.mock('../../api/client', () => ({ apiClient: mocks }));
const authValue = vi.hoisted(() => ({
  user: {
    email: 'asha@example.com',
    candidateProfile: { fullName: 'Asha Rao', phone: '9000000000', location: 'Chennai' }
  }
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => authValue }));
const appValue = vi.hoisted(() => ({ activeCandidate: null, showToast: vi.fn() }));
vi.mock('../../context/AppContext', () => ({ useApp: () => appValue }));

import { InternalApplyModal } from './InternalApplyModal';

const job = {
  id: 'job-1',
  title: 'QA Engineer',
  company: { name: 'Acme' },
  screeningQuestions: []
};

describe('InternalApplyModal resume selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.applyInternal.mockResolvedValue({ id: 'app-1' });
  });

  it('auto-selects the latest resume version', async () => {
    mocks.listResumes.mockResolvedValue([{ id: 'res-1', title: 'My Resume' }]);
    mocks.listResumeVersions.mockResolvedValue([
      { id: 'ver-old', versionName: 'Old copy', updatedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'ver-new', versionName: 'Latest copy', updatedAt: '2027-01-01T00:00:00.000Z' }
    ]);
    render(<InternalApplyModal job={job} isOpen onClose={vi.fn()} />);
    const latest = await screen.findByRole('radio', { name: /Latest copy/ });
    expect(latest).toBeChecked();
    expect(screen.getByRole('radio', { name: /Old copy/ })).not.toBeChecked();
  });

  it('offers "Use my resume" when a resume exists but has no version', async () => {
    mocks.listResumes.mockResolvedValue([
      { id: 'res-1', title: 'Asha Resume', updatedAt: '2027-01-01T00:00:00.000Z' }
    ]);
    mocks.listResumeVersions.mockResolvedValue([]);
    render(<InternalApplyModal job={job} isOpen onClose={vi.fn()} />);
    const option = await screen.findByRole('radio', { name: /Use my resume — Asha Resume/ });
    expect(option).toBeChecked();
    expect(screen.queryByText(/add a resume.*first/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Submit Application/ }));
    await vi.waitFor(() => expect(mocks.applyInternal).toHaveBeenCalled());
    const payload = mocks.applyInternal.mock.calls.at(-1)[0];
    expect(payload.jobId).toBe('job-1');
    expect(payload.resumeId).toBe('res-1');
    expect(payload.resumeVersionId).toBeUndefined();
    expect(await screen.findByText(/Application Submitted Successfully/)).toBeInTheDocument();
  });

  it('only shows upload CTA when there is truly no resume', async () => {
    mocks.listResumes.mockResolvedValue([]);
    render(<InternalApplyModal job={job} isOpen onClose={vi.fn()} />);
    expect(await screen.findByRole('link', { name: 'Upload your resume' })).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });
});
