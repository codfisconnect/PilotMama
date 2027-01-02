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
  const [similarJobs, setSimilarJobs] = useState<any[]>([]);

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

  // Similar Chennai jobs: use API-provided list when present, else search
  // the same title in Chennai.
  useEffect(() => {
    if (!job?.id) return;
    if (Array.isArray(job.similarJobs) && job.similarJobs.length > 0) {
      setSimilarJobs(job.similarJobs.filter((j: any) => j.id !== job.id).slice(0, 5));
      return;
    }
    if (typeof (apiClient as any).getCanonicalJobs !== 'function') return;
    let mounted = true;
    (apiClient as any)
      .getCanonicalJobs({ q: job.title, location: 'Chennai', page: 1, pageSize: 6 })
      .then((res: any) => {
        if (!mounted) return;
        const list = Array.isArray(res?.data) ? res.data : [];
        setSimilarJobs(list.filter((j: any) => j.id !== job.id).slice(0, 5));
      })
      .catch(() => { /* similar jobs are best-effort */ });
    return () => { mounted = false; };
  }, [job]);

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

  const pretty = (v?: string | null) =>
    v ? v.replace(/_/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase()) : '';
  const postedRaw = job?.sourcePublishedAt || job?.postedAt || job?.createdAt;
  const postedDate = postedRaw
    ? new Date(postedRaw).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '';
  const workMode = job?.remoteType && job.remoteType !== 'UNKNOWN' ? pretty(job.remoteType) : '';
  const jobType = job?.employmentType && job.employmentType !== 'OTHER' ? pretty(job.employmentType) : '';
  const salaryText = job && (job.salaryMin != null || job.salaryMax != null)
    ? `₹${Number(job.salaryMin ?? job.salaryMax).toLocaleString('en-IN')}${job.salaryMin != null && job.salaryMax != null ? ` – ₹${Number(job.salaryMax).toLocaleString('en-IN')}` : ''} per year`
    : '';
  const experienceText = job && (job.experienceMin != null || job.experienceMax != null)
    ? `${job.experienceMin ?? 0}${job.experienceMax != null ? `–${job.experienceMax}` : '+'} years experience`
    : '';
  const description = typeof job?.description === 'string' ? job.description.trim() : '';
  const thinDescription = !description
    || description.length < 120
    || description.toLowerCase() === String(job?.title || '').trim().toLowerCase();
  const companyPageUrl = job?.externalApplyUrl || job?.jobDetailUrl || job?.sourceUrl || job?.applicationUrl || '';
  const skillNames: string[] = Array.isArray(job?.skills)
    ? job.skills.map((sk: any) => (typeof sk === 'string' ? sk : sk?.name)).filter(Boolean)
    : [];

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
            <section className="jobpage-facts" aria-label="Job details">
              <dl>
                {job.company?.name && (<div><dt>Company</dt><dd>{job.company.name}</dd></div>)}
                {(job.location || job.city) && (<div><dt>Location</dt><dd>{job.location || job.city}</dd></div>)}
                {jobType && (<div><dt>Job type</dt><dd>{jobType}</dd></div>)}
                {workMode && (<div><dt>Work mode</dt><dd>{workMode}</dd></div>)}
                {postedDate && (<div><dt>Posted on</dt><dd>{postedDate}</dd></div>)}
                {experienceText && (<div><dt>Experience</dt><dd>{experienceText}</dd></div>)}
                {salaryText && (<div><dt>Salary</dt><dd>{salaryText}</dd></div>)}
              </dl>
            </section>
            {thinDescription ? (
              <section className="jobpage-desc jobpage-thin">
                <h2>Full details on company page</h2>
                <p>
                  {job.company?.name || 'The company'} has not shared the full description
                  here yet. Please check the company page for complete details before applying.
                </p>
                {companyPageUrl && (
                  <a
                    className="jobpage-secondary"
                    href={companyPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    See full details on company page
                  </a>
                )}
              </section>
            ) : (
              <section className="jobpage-desc">
                <h2>Job description</h2>
                <div className="jobpage-pre">{description}</div>
              </section>
            )}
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
            {skillNames.length > 0 && (
              <section>
                <h2>Skills</h2>
                <p>{skillNames.join(' · ')}</p>
              </section>
            )}
            {similarJobs.length > 0 && (
              <section className="jobpage-similar">
                <h2>Similar jobs in Chennai</h2>
                <ul>
                  {similarJobs.map((sim: any) => (
                    <li key={sim.id}>
                      <a
                        href={jobPath(sim)}
                        onClick={e => {
                          e.preventDefault();
                          window.history.pushState({}, '', jobPath(sim));
                          onNavigate('job-detail', sim.id);
                        }}
                      >
                        <span className="jobpage-similar-title">{sim.title}</span>
                        <span className="jobpage-similar-meta">
                          {sim.company?.name || ''}
                          {(sim.location || sim.city) ? ` · ${sim.location || sim.city}` : ''}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </article>
        )}
      </main>
    </div>
  );
};
