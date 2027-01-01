import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const mockGetJob = vi.hoisted(() => vi.fn());
const mockSaveJob = vi.hoisted(() => vi.fn());
vi.mock('../api/client', () => ({
  apiClient: { getCanonicalJobById: mockGetJob, saveJob: mockSaveJob }
}));

import { PublicLandingPage } from './PublicLandingPage';
import { JobDetailPage } from './JobDetailPage';

const JOB_ID = '123e4567-e89b-12d3-a456-426614174000';

describe('PublicLandingPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders Jobs in Chennai with live count, latest jobs and top companies', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          data: {
            chennaiJobCount: 4192,
            totalPublicJobs: 18000,
            companyCount: 103,
            latestChennaiJobs: [
              {
                id: JOB_ID,
                title: 'Senior Engineer',
                location: 'Chennai, India',
                url: `/jobs/${JOB_ID}-senior-engineer-virtusa-chennai`,
                company: { id: 'c1', name: 'Virtusa' }
              }
            ],
            topCompanies: [
              { id: 'c1', name: 'Virtusa', chennaiJobCount: 183, activeJobCount: 900 }
            ],
            areas: [{ term: 'sholinganallur', label: 'Sholinganallur', count: 98 }]
          }
        })
      })
    );
    const onNavigate = vi.fn();
    render(<PublicLandingPage onNavigate={onNavigate} isAuthenticated={false} />);
    expect(await screen.findByRole('heading', { name: 'Jobs in Chennai' })).toBeInTheDocument();
    expect(await screen.findByText(/4,192 Chennai openings/)).toBeInTheDocument();
    expect(await screen.findByText('Senior Engineer')).toBeInTheDocument();
    expect(screen.getByText(/183 Chennai jobs/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Senior Engineer'));
    expect(onNavigate).toHaveBeenCalledWith('job-detail', JOB_ID);
    expect(window.location.pathname).toBe(`/jobs/${JOB_ID}-senior-engineer-virtusa-chennai`);
  });
});

describe('JobDetailPage', () => {
  beforeEach(() => {
    mockGetJob.mockReset();
    mockSaveJob.mockReset();
  });

  it('browses without login; apply prompts login', async () => {
    mockGetJob.mockResolvedValue({
      data: {
        id: JOB_ID,
        title: 'Senior Engineer',
        description: 'Build things in Chennai.',
        location: 'Chennai, India',
        company: { id: 'c1', name: 'Virtusa' },
        requirements: ['TypeScript'],
        skills: [{ name: 'React' }]
      }
    });
    const onNavigate = vi.fn();
    render(<JobDetailPage jobId={JOB_ID} isAuthenticated={false} onNavigate={onNavigate} />);
    expect(await screen.findByRole('heading', { name: 'Senior Engineer' })).toBeInTheDocument();
    expect(screen.getByText(/Share on WhatsApp/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Login to apply' }));
    expect(onNavigate).toHaveBeenCalledWith('auth');
  });

  it('shows gone state for a gated/expired job', async () => {
    mockGetJob.mockRejectedValue(new Error('404'));
    render(<JobDetailPage jobId={JOB_ID} isAuthenticated={false} onNavigate={vi.fn()} />);
    expect(await screen.findByText('This job is no longer available.')).toBeInTheDocument();
  });
});
