import React, { useEffect, useState } from 'react';
import { MapPin, Building2, Bookmark, Share2, ArrowLeft } from 'lucide-react';
import { apiClient } from '../api/client';
import { jobPath } from '../utils/jobSlug';
import './JobDetailPage.css';

interface Props {
  jobId: string;
  isAuthenticated: boolean;
  onNavigate: (tab: string, id?: string) => void;
}

/**
 * Indexable/shareable job page at /jobs/<uuid>-<slug>. Browse without
 * login; Apply/Save ask for login first. Apply continues into the
 * existing JobsPage apply flow (assisted external / internal modal).
 */
export const JobDetailPage: React.FC<Props> = ({ jobId, isAuthenticated, onNavigate }) => {
  const [job, setJob] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    setJob(null);
    setError(null);
    apiClient
      .getCanonicalJobById(jobId)
      .then((res: any) => {
        if (!mounted) return;
        const data = res?.data || res;
        if (!data?.id) throw new Error('not found');
        setJob(data);
        document.title = `${data.title} at ${data.company?.name || ''} | Pilot Mama`;
        // Canonicalise the URL bar to the current slug without reload.
        const canonical = jobPath(data);
        if (window.location.pathname !== canonical) {
          window.history.replaceState({}, '', canonical);
        }
      })
      .catch(() => {
        if (mounted) setError('This job is no longer available.');
      });
    return () => {
      mounted = false;
    };
  }, [jobId]);

  const apply = () => {
    if (!isAuthenticated) {
      onNavigate('auth');
      return;
    }
    onNavigate('jobs', jobId);
  };

  const save = async () => {
    if (!isAuthenticated) {
      onNavigate('auth');
      return;
    }
    try {
      await apiClient.saveJob(jobId);
      setSaved(true);
      setSaveError(null);
    } catch {
      setSaveError('Could not save this job. Please try again.');
    }
  };

  const shareUrl = job ? `https://pilotmama.in${jobPath(job)}` : 'https://pilotmama.in/jobs';
  const shareText = job
    ? encodeURIComponent(`${job.title} at ${job.company?.name || ''} (${job.location || job.city || 'Chennai'}) — apply here: ${shareUrl}`)
    : '';

  return (
    <div className="jobpage">
      <header className="jobpage-header">
        <button type="button" className="jobpage-back" onClick={() => onNavigate('landing')}>
          <ArrowLeft size={18} aria-hidden /> Jobs in Chennai
        </button>
        <button
          type="button"
          className="jobpage-login"
          onClick={() => onNavigate(isAuthenticated ? 'dashboard' : 'auth')}
        >
          {isAuthenticated ? 'Dashboard' : 'Login'}
        </button>
      </header>

      <main className="jobpage-main">
        {error && (
          <div className="jobpage-gone">
            <h1>{error}</h1>
            <p>It may have closed, or the company may not be hiring in Chennai right now.</p>
            <button type="button" className="jobpage-apply" onClick={() => onNavigate('landing')}>
              Browse latest Chennai jobs
            </button>
          </div>
        )}
        {!job && !error && <p className="jobpage-muted">Loading job…</p>}
        {job && (
          <article>
            <h1>{job.title}</h1>
            <p className="jobpage-meta">
              <Building2 size={16} aria-hidden />{' '}
              <button
                type="button"
                className="jobpage-company"
                onClick={() => job.company?.id && onNavigate('companies', job.company.id)}
              >
                {job.company?.name}
              </button>
              {(job.location || job.city) && (
                <>
                  {' · '}
                  <MapPin size={16} aria-hidden /> {job.location || job.city}
                </>
              )}
            </p>
            <div className="jobpage-actions">
              <button type="button" className="jobpage-apply" onClick={apply}>
                {isAuthenticated ? 'Apply now' : 'Login to apply'}
              </button>
              <button type="button" className="jobpage-secondary" onClick={save}>
                <Bookmark size={16} aria-hidden /> {saved ? 'Saved' : 'Save job'}
              </button>
              <a
                className="jobpage-secondary"
                href={`https://wa.me/?text=${shareText}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Share2 size={16} aria-hidden /> Share on WhatsApp
              </a>
            </div>
            {saveError && <p className="jobpage-error">{saveError}</p>}
            <section className="jobpage-desc">
              <h2>Job description</h2>
              <div className="jobpage-pre">{job.description}</div>
            </section>
            {Array.isArray(job.requirements) && job.requirements.length > 0 && (
              <section>
                <h2>Requirements</h2>
                <ul>
                  {job.requirements.map((r: string, i: number) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </section>
            )}
            {Array.isArray(job.skills) && job.skills.length > 0 && (
              <section>
                <h2>Skills</h2>
                <p>{job.skills.map((s: any) => s.name).filter(Boolean).join(' · ')}</p>
              </section>
            )}
          </article>
        )}
      </main>
    </div>
  );
};
